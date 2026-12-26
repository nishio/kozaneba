import { act } from "@testing-library/react";
import { getGlobal } from "reactn";
import { expect, test, vi } from "vitest";
import { has_pending_retry } from "./save";
import {
  deliver, documents, edit_title, fire_retries, hold_next_save, open_board_before_each_test,
} from "./test-fixtures/board_saves";

// The real watcher, save, subscription and retry timer, against an in-memory
// Firestore (test-fixtures/fake_board_firestore.ts).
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

// The save is waiting to retry (offline) when the tab is signed out. The
// retry timer clears the retry and calls save(), which only opens the sign-in
// dialog (save.ts schedule_retry, not_login_then_show_dialog). PR 141 kept
// is_local_change for this case in the watcher, not in the retry.
test("an edit waiting for a retry is not replaced by another device's save after signing out", async () => {
  const firestore = await import("./test-fixtures/fake_board_firestore");
  const user = firestore.auth.currentUser;
  try {
    const mine = hold_next_save("A");
    await edit_title("Mine");
    await act(async () => { mine.fail(); });
    expect(has_pending_retry("A")).toBe(true);

    (firestore.auth as { currentUser: unknown }).currentUser = null;
    await fire_retries();

    const theirs = { ...documents.get("A")!, title: "Theirs", last_updated: 20 };
    documents.set("A", theirs);
    await act(async () => { deliver("A", theirs); });

    expect.soft(getGlobal().save_conflict).toBe("A");
    expect(getGlobal().title).toBe("Mine");
  } finally {
    (firestore.auth as { currentUser: unknown }).currentUser = user;
  }
});
