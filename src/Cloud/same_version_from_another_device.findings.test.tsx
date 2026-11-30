import { act, screen } from "@testing-library/react";
import { getGlobal } from "reactn";
import { expect, test, vi } from "vitest";
import {
  deliver, documents, edit_title, hold_next_save, open_board_before_each_test,
} from "./test-fixtures/board_saves";

// The real watcher, save, subscription and status bar, against an in-memory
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

// mark_local_changed makes last_updated = max(Date.now(), floor(prev) + 1)
// + Math.random(). Near Date.now() a double keeps 12 bits below the
// millisecond, so two devices that edit in the same millisecond get the same
// value with probability about 1/4097. The test gives the other device this
// tab's value directly; it does not reproduce how often that happens.
const another_device_saves_the_same_version = async (title: string) => {
  const theirs = { ...documents.get("A")!, title, last_updated: getGlobal().last_updated };
  documents.set("A", theirs);
  await act(async () => { deliver("A", theirs); });
};

test("an edit is not shown as saved when another device saved the same version first", async () => {
  const mine = hold_next_save("A");
  await edit_title("Mine");
  await another_device_saves_the_same_version("Theirs");
  await act(async () => { mine.release(); });

  const saved = documents.get("A")?.title === "Mine";
  const conflict = getGlobal().save_conflict === "A";
  expect.soft(screen.getByTestId("save-status")).not.toHaveTextContent(/^done/);
  expect(saved || conflict).toBe(true);
});

test("the next edit does not overwrite another device's save of the same version", async () => {
  const mine = hold_next_save("A");
  await edit_title("Mine");
  await another_device_saves_the_same_version("Theirs");
  await act(async () => { mine.release(); });
  await edit_title("Mine again");

  const kept = documents.get("A")?.title === "Theirs";
  const conflict = getGlobal().save_conflict === "A";
  expect(kept || conflict).toBe(true);
});

test("the transaction detects a collision before the other device's snapshot arrives", async () => {
  const mine = hold_next_save("A");
  await edit_title("Mine");
  const remote = { ...documents.get("A")!, title: "Theirs", last_updated: getGlobal().last_updated };
  documents.set("A", remote);
  await act(async () => { mine.release(); });

  expect(getGlobal().save_conflict).toBe("A");
  expect(getGlobal().title).toBe("Mine");
  expect(documents.get("A")?.title).toBe("Theirs");
});

test("a clean tab follows a changed document with the same version", async () => {
  await another_device_saves_the_same_version("Theirs");
  expect(getGlobal().title).toBe("Theirs");
  await edit_title("After following");
  expect(documents.get("A")?.title).toBe("After following");
});
