import { act, render, screen } from "@testing-library/react";
import { getGlobal, setGlobal } from "reactn";
import { expect, test, vi } from "vitest";
import { LocalDraftKeeper } from "../App/LocalDraftKeeper";
import { toggle_physics } from "../Physics/physics";
import { mark_local_changed } from "../utils/mark_local_changed";
import { attempts, documents, open_board_before_each_test } from "./test-fixtures/board_saves";

// The real watcher, save, subscription, retry timer and Make Copy, against an
// in-memory Firestore (test-fixtures/fake_board_firestore.ts) whose next read
// can be held or failed per board.
vi.mock("./init_firebase", async () => {
  const f = await import("./test-fixtures/fake_board_firestore");
  return { db: f.db, auth: f.auth };
});
vi.mock("firebaseui", () => ({ auth: { AuthUI: class {} } }));
vi.mock("./backup_store", () => ({ add_backup: vi.fn(), backup_if_enabled: vi.fn() }));
vi.mock("../API/KozanebaAPI", () => ({
  kozaneba: { constants: { to_make_local_backup: false } },
}));

open_board_before_each_test();

test("leaving warns while the watcher defers an edited cloud board", async () => {
  render(<LocalDraftKeeper />);
  // While physics is running the watcher deliberately waits before saving.
  // This makes the interval between editing and submitting observable.
  toggle_physics();
  try {
    await act(async () => {
      setGlobal({ title: "Unsaved title" });
      mark_local_changed();
    });
    expect(getGlobal().is_local_change).toBe(true);
    expect(attempts).toHaveLength(0);
    expect(documents.get("A")?.title).toBe("Original");

    const leave = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leave);
    expect(leave.defaultPrevented).toBe(true);
  } finally {
    await act(async () => { toggle_physics(); });
  }
});

test("the status bar shows the unsaved edit while the watcher defers it", async () => {
  toggle_physics();
  try {
    await act(async () => {
      setGlobal({ title: "Unsaved title" });
      mark_local_changed();
    });
    expect(getGlobal().is_local_change).toBe(true);
    expect(documents.get("A")?.title).toBe("Original");
    const status = screen.getByTestId("save-status");
    expect(status).toBeVisible();
    expect(status).toHaveTextContent(/^not saved yet$/);
  } finally {
    await act(async () => { toggle_physics(); });
  }
});

// Another way the watcher keeps an edit: an anyone_writable board edited while
// signed out (LocalChangeWatcher keeps is_local_change and shows the sign-in
// dialog). has_unsaved_work (LocalDraft.ts) does not look at is_local_change.
test("leaving warns about an edit kept while signed out", async () => {
  const firestore = await import("./test-fixtures/fake_board_firestore");
  const user = firestore.auth.currentUser;
  render(<LocalDraftKeeper />);
  try {
    (firestore.auth as { currentUser: unknown }).currentUser = null;
    await act(async () => {
      setGlobal({ anyone_writable: true, user: null, writers: ["someone"] });
    });
    await act(async () => {
      setGlobal({ title: "Unsaved title" });
      mark_local_changed();
    });
    expect(getGlobal().is_local_change).toBe(true);
    expect(attempts).toHaveLength(0);

    const leave = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leave);
    expect(leave.defaultPrevented).toBe(true);
  } finally {
    (firestore.auth as { currentUser: unknown }).currentUser = user;
  }
});
