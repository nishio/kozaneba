import { act, render, screen } from "@testing-library/react";
import { getGlobal, setGlobal } from "reactn";
import { expect, test, vi } from "vitest";
import { CloudSaveDialog } from "../Dialog/CloudSaveDialog";
import { make_copy } from "../utils/make_copy";
import { auth } from "./test-fixtures/fake_board_firestore";
import {
  attempts, deliver, documents, edit_title, fire_retries, hold_next_save, open_board_before_each_test,
  open_copy,
} from "./test-fixtures/board_saves";

// Counterexamples found by the Lean model verification/lean-save-switch
// (the scenario and the shortest sequence are named above each test).
// They drive the real watcher, save, subscription, retry timer, Make Copy and
// sign-in dialog against the in-memory Firestore of test-fixtures. This file
// adds one thing to it: the creation of the new board (db.collection().add)
// can be held, so that the user can edit while Make Copy is waiting.

const firebaseUI = vi.hoisted(() => ({
  signInSuccess: undefined as (() => boolean) | undefined,
}));
const creation = vi.hoisted(() => ({ gate: undefined as Promise<void> | undefined }));
vi.mock("./init_firebase", async () => {
  const f = await import("./test-fixtures/fake_board_firestore");
  const collection = () => {
    const c = f.db.collection();
    return {
      ...c,
      add: async (doc: Parameters<typeof c.add>[0]) => {
        const gate = creation.gate;
        creation.gate = undefined;
        await gate;
        return c.add(doc);
      },
    };
  };
  return {
    db: { ...f.db, collection },
    auth: f.auth,
    GoogleAuthProvider: { PROVIDER_ID: "google.com" },
  };
});
vi.mock("firebaseui", () => ({
  auth: { AuthUI: class {
    reset() {}
    start(_selector: string, options: { callbacks: { signInSuccessWithAuthResult: () => boolean } }) {
      firebaseUI.signInSuccess = options.callbacks.signInSuccessWithAuthResult;
    }
  } },
}));
vi.mock("./ensureFirebaseUiCss", () => ({ ensureFirebaseUiCss: vi.fn() }));
vi.mock("./backup_store", () => ({ add_backup: vi.fn(), backup_if_enabled: vi.fn() }));
vi.mock("../API/KozanebaAPI", () => ({
  kozaneba: { constants: { to_make_local_backup: false } },
}));

open_board_before_each_test();

const session = auth as { currentUser: typeof auth.currentUser | null };

const hold_creation = () => {
  let release!: () => void;
  creation.gate = new Promise<void>((resolve) => { release = resolve; });
  return { release };
};

const shows_saved = () => (screen.queryByTestId("save-status")?.textContent ?? "").startsWith("done");

// Lean S1a (main): the original's save finishes after the copy is open, and
// the copy has two saves in flight whose transactions commit out of order.
test("after Make Copy, a late result of the original does not let an older save of the copy overwrite a newer one", async () => {
  const original = hold_next_save("A");
  await edit_title("Edited original");
  await open_copy();
  const older = hold_next_save("B");
  await edit_title("Copy 1");
  await edit_title("Copy 2"); // its transaction reads and commits at once
  expect(documents.get("B")?.title).toBe("Copy 2");

  await act(async () => { original.release(); });
  await act(async () => { deliver("B", documents.get("B")!); });
  await act(async () => { older.release(); });

  expect.soft(getGlobal().title).toBe("Copy 2");
  expect(documents.get("B")?.title).toBe("Copy 2");
});

// Lean S1 (main and the fix): an edit while Make Copy waits for the new
// board. The watcher saves it to the original (cloud_ba is still A).
// Which board should hold it is a decision; the two tests below are the two
// answers. Both share: the original keeps the edit.
const rename_while_copying = async () => {
  const creating = hold_creation();
  await act(async () => { make_copy(); });
  expect(getGlobal().cloud_ba).toBe("A");
  await edit_title("Renamed while copying");
  await act(async () => { creating.release(); });
  expect(getGlobal().cloud_ba).toBe("B");
  expect(documents.get("A")?.title).toBe("Renamed while copying");
};

// Answer 1: the copy is what the screen showed when it opened.
// 既知の失敗（2026-12-09）: コピーの作成を待つ間の編集（物理演算の移動を含む）をどの盤面に入れるかは未決。下の「保存済みの間は一致」と組で、案 1（コピーに入れる）なら両方通る。
test.fails("an edit made while the copy is being created stays on the copy's screen and is saved to the copy", async () => {
  await rename_while_copying();
  await act(async () => { deliver("B", documents.get("B")!); });

  expect.soft(getGlobal().title).toBe("Renamed while copying");
  expect(documents.get("B")?.title).toBe("Renamed while copying");
});

// Answer 2: the copy is what was sent when Make Copy was pressed. Then the
// copy's screen must not show a title that the copy on the server lacks while
// the status bar says it is saved.
// 既知の失敗（2026-12-09）: 上と同じ未決。
test.fails("while the copy shows saved, its screen matches the copy on the server", async () => {
  await rename_while_copying();
  const before_first_snapshot = { saved: shows_saved(), title: getGlobal().title };
  await act(async () => { deliver("B", documents.get("B")!); });

  expect.soft(before_first_snapshot.saved && before_first_snapshot.title !== documents.get("B")!.title).toBe(false);
  expect(getGlobal().title).toBe(documents.get("B")!.title);
});

// Lean S4 (main): the retry fires while signed out and opens the sign-in
// dialog. The sign-in callback runs before onAuthStateChanged sets g.user.
test("signing back in from the retry dialog keeps the writer-only board, even before g.user is set", async () => {
  const originalUser = session.currentUser;
  const profile = getGlobal().user;
  firebaseUI.signInSuccess = undefined;
  render(<CloudSaveDialog />);
  try {
    const pending = hold_next_save("A");
    await edit_title("Offline edit");
    await act(async () => { pending.fail(); });
    session.currentUser = null;
    await act(async () => { await setGlobal({ user: null }); });
    await fire_retries();
    expect(screen.getByRole("dialog")).toBeVisible();

    session.currentUser = originalUser;
    await act(async () => { firebaseUI.signInSuccess!(); });
    await act(async () => { await setGlobal({ user: profile }); });

    expect.soft(getGlobal().cloud_ba).toBe("A");
    expect.soft(documents.get("A")?.title).toBe("Offline edit");
    expect([...documents.keys()]).toEqual(["A"]);
  } finally {
    session.currentUser = originalUser;
  }
});

// Lean S7 (main and the fix): the dialog is opened without a request (the
// developer menu's Cloud Save). Same order of the callback and g.user.
test("signing in from a dialog opened without a request keeps the writer-only board, even before g.user is set", async () => {
  const originalUser = session.currentUser;
  const profile = getGlobal().user;
  firebaseUI.signInSuccess = undefined;
  render(<CloudSaveDialog />);
  try {
    session.currentUser = null;
    await act(async () => { await setGlobal({ user: null }); });
    await act(async () => { await setGlobal({ dialog: "CloudSave" }); });
    expect(screen.getByRole("dialog")).toBeVisible();

    session.currentUser = originalUser;
    await act(async () => { firebaseUI.signInSuccess!(); });
    await act(async () => { await setGlobal({ user: profile }); });

    expect.soft(getGlobal().cloud_ba).toBe("A");
    expect([...documents.keys()]).toEqual(["A"]);
    expect(attempts).toEqual([]);
  } finally {
    session.currentUser = originalUser;
  }
});
