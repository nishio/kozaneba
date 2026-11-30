import { act, screen } from "@testing-library/react";
import { getGlobal } from "reactn";
import { expect, test, vi } from "vitest";
import { has_pending_retry } from "./save";
import { begin_write, version_origin, note_server_version } from "./sync_version";
import {
  attempts, deliver, documents, edit_title, fire_retries, hold_next_save, open_copy,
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

test("a write on A cannot authorize overwriting a newer version on B", () => {
  const sent = { last_updated: 20 };
  const copy = { last_updated: 15 };
  begin_write("A", sent);
  expect(version_origin("A", sent)).toBe("own");
  note_server_version("B", copy);
  expect(version_origin("B", copy)).toBe("base");
  expect(version_origin("B", sent)).toBe("other");
});

test("a retry scheduled before Make Copy makes no write on the open copy", async () => {
  const original = hold_next_save("A");
  await edit_title("Edited original");
  await act(async () => { original.fail(); });
  expect(has_pending_retry("A")).toBe(true);
  await open_copy();
  await fire_retries();
  expect(attempts).toEqual(["A"]);
  expect(has_pending_retry("A")).toBe(false);
});

// The pending-write gate in set_up_read_subscription.tsx (hasPendingWrites).
// Only the display is checked. Releasing the save afterwards ends in a
// conflict in this harness, because the pending snapshot moved the base to a
// version not yet on the server; saves here are transactions, which Firestore
// does not apply locally, so that snapshot is not expected in the app.
test("a snapshot with pending writes does not mark the displayed edit done", async () => {
  await open_copy();
  hold_next_save("B");
  await edit_title("Edited copy");
  const edit_version = getGlobal().last_updated;
  await act(async () => {
    deliver("B", { ...documents.get("B")!, title: "Edited copy", last_updated: edit_version }, true);
  });
  expect(documents.get("B")?.last_updated).not.toBe(edit_version);
  expect(screen.getByTestId("save-status")).toHaveTextContent("uploading");
});
