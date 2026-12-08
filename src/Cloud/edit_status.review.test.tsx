import { act, fireEvent, render, screen } from "@testing-library/react";
import { getGlobal, setGlobal } from "reactn";
import { expect, test, vi } from "vitest";
import { CloudSaveDialog } from "../Dialog/CloudSaveDialog";
import { toggle_physics } from "../Physics/physics";
import { make_copy } from "../utils/make_copy";
import { initial_save } from "./initial_save";
import * as anonymous from "./signInAsAnonymousUser";
import { auth } from "./test-fixtures/fake_board_firestore";
import {
  deliver, documents, edit_title, fire_retries, hold_next_save, open_board_before_each_test,
} from "./test-fixtures/board_saves";

const firebaseUI = vi.hoisted(() => ({
  signInSuccess: undefined as (() => boolean) | undefined,
}));
vi.mock("./init_firebase", async () => {
  const f = await import("./test-fixtures/fake_board_firestore");
  return { db: f.db, auth: f.auth, GoogleAuthProvider: { PROVIDER_ID: "google.com" } };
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

const edit_offline = async () => {
  const pending = hold_next_save("A");
  await edit_title("Offline edit");
  await act(async () => { pending.fail(); });
};

test("stopping physics finishes the save of the layout when a preceding edit was in flight", async () => {
  render(<div id="appbar" />); // fit_to_contents measures it when loading items
  const item = (id: string) => ({ type: "kozane", id, text: id, position: [0, 0], scale: 1 });
  const initial = {
    ...documents.get("A")!, last_updated: 11,
    itemStore: { k1: item("k1"), k2: item("k2") }, drawOrder: ["k1", "k2"],
  };
  documents.set("A", initial);
  await act(async () => { deliver("A", initial); });
  const pending = hold_next_save("A");
  await edit_title("Arrange these items");
  toggle_physics();
  try {
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(getGlobal().itemStore["k1"]!.position).not.toEqual([0, 0]);
  } finally {
    await act(async () => { toggle_physics(); });
  }
  await act(async () => { pending.release(); });
  await act(async () => { deliver("A", documents.get("A")!); });
  await fire_retries();

  expect.soft(documents.get("A")!.itemStore.k1.position).toEqual(getGlobal().itemStore["k1"]!.position);
  expect(screen.getByTestId("save-status")).toHaveTextContent("done");
});

test("another device can still update a clean signed-out tab after a newer edit succeeded", async () => {
  const originalUser = session.currentUser;
  try {
    await edit_offline();
    await edit_title("Saved before the retry timer");
    const saved = documents.get("A")!;
    expect(saved.title).toBe("Saved before the retry timer");
    await act(async () => { deliver("A", saved); });
    expect(screen.getByTestId("save-status")).toHaveTextContent("done");

    session.currentUser = null;
    await act(async () => { await setGlobal({ user: null }); });
    await fire_retries();

    const remote = { ...saved, title: "Edited on the other device", last_updated: saved.last_updated + 1 };
    documents.set("A", remote);
    await act(async () => { deliver("A", remote); });
    expect.soft(getGlobal().save_conflict).toBe("");
    expect(getGlobal().title).toBe(remote.title);
  } finally {
    session.currentUser = originalUser;
  }
});

test("signing back into the same account from the retry dialog keeps the original writer-only board", async () => {
  const originalUser = session.currentUser;
  const profile = getGlobal().user;
  firebaseUI.signInSuccess = undefined;
  render(<CloudSaveDialog />);
  try {
    await edit_offline();
    session.currentUser = null;
    await act(async () => { await setGlobal({ user: null }); });
    await fire_retries();
    expect(screen.getByRole("dialog")).toBeVisible();
    expect(firebaseUI.signInSuccess).toBeDefined();

    session.currentUser = originalUser;
    await act(async () => { await setGlobal({ user: profile }); });
    await act(async () => { firebaseUI.signInSuccess!(); });

    expect.soft(getGlobal().cloud_ba).toBe("A");
    expect.soft(documents.get("A")?.title).toBe("Offline edit");
    expect.soft(documents.get(getGlobal().cloud_ba)?.anyone_writable).toBe(false);
    expect([...documents.keys()]).toEqual(["A"]);
  } finally {
    session.currentUser = originalUser;
  }
});

test.each(["retry", "copy", "first save"] as const)(
  "anonymous sign-in continues the requested operation: %s", async (operation) => {
    const originalUser = session.currentUser;
    const profile = getGlobal().user!;
    const signIn = vi.spyOn(anonymous, "signInAsAnonymousUser").mockImplementation(async () => {
      session.currentUser = { uid: "guest" };
      await setGlobal({ user: { ...profile, uid: "guest" } });
    });
    render(<CloudSaveDialog />);
    try {
      if (operation === "retry") await edit_offline();
      session.currentUser = null;
      await act(async () => { await setGlobal({ user: null }); });
      if (operation === "retry") await fire_retries();
      if (operation === "copy") await act(async () => { make_copy(); });
      if (operation === "first save") {
        await act(async () => { await setGlobal({ cloud_ba: "" }); initial_save(); });
      }
      await act(async () => { fireEvent.click(screen.getByTestId("continue-as-anonymous-user")); });
      expect(signIn).toHaveBeenCalledOnce();
      if (operation === "retry") {
        // The guest has no write permission on this board.
        expect([...documents.keys()]).toEqual(["A"]);
        expect(getGlobal().cloud_ba).toBe("A");
        expect(getGlobal().title).toBe("Offline edit");
        expect(getGlobal().is_local_change).toBe(true);
      } else {
        expect(getGlobal().cloud_ba).toBe("B");
        expect(documents.get("B")).toMatchObject({
          writers: ["guest"], anyone_writable: operation === "first save",
          title: operation === "copy" ? "Original (copy)" : "Original",
        });
      }
    } finally {
      session.currentUser = originalUser;
      signIn.mockRestore();
    }
  },
);
