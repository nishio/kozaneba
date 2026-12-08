import { act, render } from "@testing-library/react";
import { createElement } from "react";
import { getGlobal } from "reactn";
import { beforeEach, expect, test, vi } from "vitest";
import { toggle_physics } from "../Physics/physics";
import { make_copy } from "../utils/make_copy";
import { add_backup } from "./backup_store";
import { save_backup_as_new } from "./LocalBackup";
import { has_pending_retry } from "./save";
import {
  deliver, documents, edit_title, fire_retries, open_board_before_each_test,
} from "./test-fixtures/board_saves";
import * as firestore from "./test-fixtures/fake_board_firestore";

// Counterexamples of the Quint model of saving (jobs/v-save-lean-quint/quint/
// model/save.qnt), against the real watcher, save, subscription, retry timer,
// Make Copy and save_backup_as_new, with the in-memory Firestore of
// test-fixtures. The same file runs on main 3ffb7b1 and on fixes-on-main.
vi.mock("./init_firebase", async () => {
  const f = await import("./test-fixtures/fake_board_firestore");
  return { db: f.db, auth: f.auth };
});
vi.mock("firebaseui", () => ({ auth: { AuthUI: class {} } }));
const backup_row = vi.hoisted(() => vi.fn<() => Promise<{ json: string }>>());
vi.mock("./backup_store", () => ({
  add_backup: vi.fn(),
  backup_if_enabled: vi.fn(),
  local_db: { backup: { where: () => ({ equals: () => ({ first: backup_row }) }) } },
}));
vi.mock("../API/KozanebaAPI", () => ({
  kozaneba: { constants: { to_make_local_backup: false } },
}));

open_board_before_each_test();
beforeEach(() => { vi.mocked(add_backup).mockClear(); });

// The commit reaches the server, but the client is told it failed with a
// transient error (for example the response is lost and the deadline passes).
const commit_then_report_transient_error_once = () => {
  const run = firestore.db.runTransaction.bind(firestore.db);
  vi.spyOn(firestore.db, "runTransaction").mockImplementationOnce(async (fn) => {
    await run(fn as never);
    throw { code: "deadline-exceeded" };
  });
};

// model: initFixAck, invariant noFalseConflictListen / noFalseConflictTxn
test("the snapshot of a save that reached the server but reported an error is not taken for another device's save", async () => {
  commit_then_report_transient_error_once();
  await edit_title("Edited");
  expect(documents.get("A")!.title).toBe("Edited");
  expect(has_pending_retry("A")).toBe(true); // the app saw the error

  await act(async () => { deliver("A", documents.get("A")!); });
  expect.soft(getGlobal().save_conflict).toBe("");
  await fire_retries();
  expect(getGlobal().save_conflict).toBe("");
  expect(getGlobal().statusBar.type).toBe("done");
});

test("the next edit after a save that reached the server but reported an error is saved", async () => {
  commit_then_report_transient_error_once();
  await edit_title("First");
  expect(documents.get("A")!.title).toBe("First");

  await edit_title("Second");
  expect.soft(getGlobal().save_conflict).toBe("");
  expect(documents.get("A")!.title).toBe("Second");
});

// model: localKeeps, then noFalseConflictTxn. Whether Firestore can deliver
// the first snapshot of a board after a transaction on it has completed is
// not confirmed: add() normally raises a local snapshot at once.
// 既知の失敗（2026-12-09）: 新しい盤面の最初の通知が、その盤面への保存より後に届く並び。本物の Firestore は add() の手元の通知を先に出すはずで、起きるかは確かめていない。
test.fails("a late first snapshot of a new copy neither undoes nor blocks the copy's saved edit", async () => {
  await act(async () => { make_copy(); });
  expect(getGlobal().cloud_ba).toBe("B");
  const at_creation = structuredClone(documents.get("B")!);
  await edit_title("Edited copy");
  expect(documents.get("B")!.title).toBe("Edited copy");

  await act(async () => { deliver("B", at_creation); });
  expect.soft(getGlobal().title).toBe("Edited copy");
  await edit_title("Edited again");
  expect.soft(getGlobal().save_conflict).toBe("");
  expect(documents.get("B")!.title).toBe("Edited again");
});

// model: step (with physics), leftBoardKeeps / somewhereKeeps. A spec
// question: where the layout moved by physics belongs when the board changes.
// 既知の失敗（2026-12-09）: 物理演算中に盤面を切り替えたとき、まだ送っていない配置をどちらの盤面のものにするかは未決（経路は開発者用コンソールの save_backup_as_new だけ）。
test.fails("layout moved by physics on the original is kept for the original when a backup is opened as a new board", async () => {
  render(createElement("div", { id: "appbar" })); // fit_to_contents measures it
  const item = (id: string) => ({ type: "kozane", id, text: id, position: [0, 0], scale: 1 });
  const initial = {
    ...documents.get("A")!, last_updated: 11,
    itemStore: { k1: item("k1"), k2: item("k2") }, drawOrder: ["k1", "k2"],
  };
  documents.set("A", initial);
  await act(async () => { deliver("A", initial); });
  backup_row.mockResolvedValue({ json: JSON.stringify({ ...initial, title: "From the backup" }) });

  toggle_physics();
  let moved: unknown;
  try {
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    moved = structuredClone(getGlobal().itemStore["k1"]!.position);
    expect(moved).not.toEqual([0, 0]);
    await act(async () => { await save_backup_as_new(1); });
    expect(getGlobal().cloud_ba).toBe("B");
  } finally {
    await act(async () => { toggle_physics(); });
  }
  await fire_retries();

  const kept_for_A = [
    documents.get("A")!.itemStore.k1.position,
    ...vi.mocked(add_backup).mock.calls.filter(([ba]) => ba === "A")
      .map(([, doc]) => (doc.itemStore as Record<string, { position: unknown }>).k1?.position),
  ];
  expect(kept_for_A).toContainEqual(moved);
});
