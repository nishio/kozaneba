import { act, screen } from "@testing-library/react";
import { getGlobal, setGlobal } from "reactn";
import { beforeEach, expect, test, vi } from "vitest";
import { mark_local_changed } from "../utils/mark_local_changed";
import { add_backup } from "./backup_store";
import { initial_save } from "./initial_save";
import { stop_current_subscription } from "./set_up_read_subscription";
import {
  deliver, documents, edit_title, fire_retries, hold_next_save, open_copy,
  open_board_before_each_test,
} from "./test-fixtures/board_saves";
import { db } from "./test-fixtures/fake_board_firestore";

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
beforeEach(() => { vi.mocked(add_backup).mockClear(); });

test("an original edit waiting to retry remains recoverable after renaming the copy", async () => {
  const original = hold_next_save("A");
  await edit_title("A before copying");
  await act(async () => { original.fail(); });
  expect(screen.getByText(/not saved yet, retrying/)).toBeVisible();
  await open_copy();
  await edit_title("B after copying");
  await fire_retries();
  expect(documents.get("B")?.title).toBe("B after copying");

  const recoverableTitles = [
    documents.get("A")?.title,
    ...vi.mocked(add_backup).mock.calls.filter(([ba]) => ba === "A").map(([, doc]) => doc.title),
  ];
  expect(recoverableTitles).toContain("A before copying");
});

test("a successful copy can follow other devices after a permission error on the original", async () => {
  const transaction = vi.spyOn(db, "runTransaction");
  try {
    transaction.mockRejectedValueOnce({ code: "permission-denied" });
    await edit_title("A after permissions changed");
    expect(getGlobal().save_error).toContain("permission");
  } finally {
    transaction.mockRestore();
  }
  await open_copy();
  const remote = { ...documents.get("B")!, last_updated: getGlobal().last_updated + 1, title: "B on my phone" };
  documents.set("B", remote);
  await act(async () => { deliver("B", remote); });
  expect.soft(getGlobal().title).toBe("B on my phone");
  expect.soft(getGlobal().save_conflict).toBe("");
  await edit_title("B on my laptop");
  expect(documents.get("B")?.title).toBe("B on my laptop");
});

test("renaming a local board while its first Cloud Save is pending keeps the new title", async () => {
  stop_current_subscription();
  await act(async () => { await setGlobal({ cloud_ba: "", title: "Local title" }); });
  const collection = db.collection();
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => { finish = resolve; });
  const add = vi.spyOn(db, "collection").mockReturnValueOnce({
    ...collection,
    add: async (doc) => {
      await gate;
      return collection.add(doc);
    },
  });
  try {
    await act(async () => { initial_save(); });
    await act(async () => {
      setGlobal({ title: "Edited during first save" });
      mark_local_changed();
    });
    expect(getGlobal().title).toBe("Edited during first save");
    await act(async () => { finish(); });
    await act(async () => { deliver("B", documents.get("B")!); });
    expect.soft(getGlobal().title).toBe("Edited during first save");
    expect.soft(documents.get("B")?.title).toBe("Edited during first save");
  } finally {
    add.mockRestore();
  }
});
