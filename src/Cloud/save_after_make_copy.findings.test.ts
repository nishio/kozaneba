import { act, screen } from "@testing-library/react";
import { getGlobal } from "reactn";
import { expect, test, vi } from "vitest";
import { has_pending_retry } from "./save";
import {
  attempts, deliver, documents, edit_title, fire_retries, hold_next_commit, hold_next_save, open_copy,
  open_board_before_each_test,
} from "./test-fixtures/board_saves";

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

test("after Make Copy, a late failure on the original preserves the copy's retry", async () => {
  const original = hold_next_save("A");
  await edit_title("Edited original");
  await open_copy();
  const copy = hold_next_save("B");
  await edit_title("Edited copy");

  await act(async () => { copy.fail(); });
  expect(has_pending_retry("B")).toBe(true);
  await act(async () => { original.fail(); });
  await fire_retries();

  expect(attempts).toEqual(["A", "B", "B"]);
  expect(documents.get("B")?.title).toBe("Edited copy");
});

test("a late failure on the original preserves an unconfirmed edit and a remote update on the copy", async () => {
  const original = hold_next_save("A");
  await edit_title("Edited original");
  await open_copy();
  const copy = hold_next_save("B");
  await edit_title("Edited copy");
  expect(screen.getByTestId("save-status")).toHaveTextContent("uploading");
  await act(async () => { original.fail(); });

  const from_another_device = {
    ...documents.get("B")!, title: "Changed elsewhere", last_updated: getGlobal().last_updated + 1,
  };
  documents.set("B", from_another_device);
  await act(async () => { deliver("B", from_another_device); });

  expect.soft(screen.queryByTestId("save-status")?.textContent ?? "").not.toMatch(/^done/);
  expect.soft(getGlobal().title).toBe("Edited copy");
  expect.soft(getGlobal().save_conflict).toBe("B");
  // The outstanding transaction now reads that same remote version. The
  // local edit was based on the initial copy, not this other device's title.
  await act(async () => { copy.release(); });
  expect(documents.get("B")?.title).toBe("Changed elsewhere");
});

test("after Make Copy, a late failure on the original does not turn the copy's retry into a conflict", async () => {
  const original = hold_next_save("A");
  await edit_title("Edited original");
  await open_copy();
  const copy = hold_next_save("B");
  await edit_title("Edited copy");
  await act(async () => { original.fail(); });
  await act(async () => { copy.fail(); });
  expect(has_pending_retry("B")).toBe(true);
  await fire_retries();

  expect(attempts).toEqual(["A", "B", "B"]);
  expect.soft(documents.get("B")?.title).toBe("Edited copy");
  expect(getGlobal().save_conflict).toBe("");
});

// No failure. The original's save had sent its read when Make Copy ran; the
// read returns after the copy is open. may_overwrite("A", ...) then sees the
// version state that Make Copy reset for B (sync_version.ts of_ba).
test("after Make Copy, a save of the original that was still reading the server still writes the original", async () => {
  const original = hold_next_save("A");
  await edit_title("Edited original");
  await open_copy();
  await act(async () => { original.release(); });

  expect(documents.get("A")?.title).toBe("Edited original");
});

// No failure. The original's save is written, but its completion arrives
// after the copy is open; end_write("A") resets the copy's version state.
test("after Make Copy, a late success on the original does not turn the copy's next save into a conflict", async () => {
  const original = hold_next_commit("A");
  await edit_title("Edited original");
  await open_copy();
  await act(async () => { original.release(); });
  expect(documents.get("A")?.title).toBe("Edited original");
  await edit_title("Edited copy");

  expect(documents.get("B")?.title).toBe("Edited copy");
  expect(getGlobal().save_conflict).toBe("");
});
