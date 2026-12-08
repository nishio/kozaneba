import { act, fireEvent, render } from "@testing-library/react";
import firebase from "firebase/compat/app";
import "firebase/compat/firestore";
import { Bytes } from "firebase/firestore";
import { createElement } from "react";
import { getGlobal } from "reactn";
import { expect, test, vi } from "vitest";
import { add_kozane } from "../API/add_kozane";
import { drag_drop_item_into_group } from "../Event/drag_drop_item_into_group";
import { set_target } from "../Event/fast_drag_manager";
import { add_multiple_kozane } from "../utils/add_multiple_kozane";
import { make_copy } from "../utils/make_copy";
import { save_backup_as_new } from "./LocalBackup";
import { has_pending_retry } from "./save";
import {
  deliver, documents, edit_title, hold_next_save, open_board_before_each_test,
} from "./test-fixtures/board_saves";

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

test("saving a second edit after a user script added a note with a Firestore byte field", async () => {
  const custom = { url: "", attachment: Bytes.fromBase64String("AQI=") };
  await act(async () => { add_kozane("Attachment", { custom }); });
  const sent = documents.get("A")!;
  const id = getGlobal().drawOrder[0]!;
  const note = sent.itemStore[id];
  expect(note.custom.attachment.toBase64()).toBe("AQI=");

  // The compat client reads a Blob for the Bytes accepted by its writer.
  // The second transaction reads that value before the first listener event.
  const readNote = { ...note, custom: { ...note.custom, attachment: firebase.firestore.Blob.fromBase64String("AQI=") } };
  documents.set("A", { ...sent, itemStore: { ...sent.itemStore, [id]: readNote } });
  await edit_title("Renamed");
  expect.soft(getGlobal().save_conflict).toBe("");
  expect(documents.get("A")!.title).toBe("Renamed");
});

test("dropping a note into a newly created group saves in the copy, without another editor", async () => {
  await act(async () => {
    add_multiple_kozane("first\nsecond");
    add_kozane("loose");
  });
  const [group, loose] = getGlobal().drawOrder;
  await act(async () => { make_copy(); });
  expect(getGlobal().cloud_ba).toBe("B");

  // Firestore serializes a document. Later edits to an in-memory array cannot
  // change either its stored value or an already delivered snapshot.
  const stored = structuredClone(documents.get("B")!);
  documents.set("B", stored);
  await act(async () => { deliver("B", structuredClone(stored)); });
  expect(stored.itemStore[group!].items).toHaveLength(2);
  const note = render(createElement("div", { onMouseDown: set_target }, "loose"));
  fireEvent.mouseDown(note.getByText("loose"));
  await act(async () => {
    drag_drop_item_into_group(group!, getGlobal().itemStore[loose!]!.position, loose!);
  });
  expect(getGlobal().drawOrder).toEqual([group]);
  expect.soft(documents.get("B")!.itemStore[group!].items).toContain(loose);
  expect(getGlobal().save_conflict).toBe("");
});

test("saving the local backup as a new board preserves its notes when versions collide", async () => {
  // The board now open and the conflict backup have the same version.
  // This is what a reload opens after resolving a same-version conflict.
  render(createElement("div", { id: "appbar" }));
  const id = "note";
  const remote = {
    ...documents.get("A")!,
    last_updated: 20,
    drawOrder: [id],
    itemStore: {
      [id]: { id, type: "kozane", position: [0, 0], scale: 1, text: "Note currently on the server" },
    },
  };
  documents.set("A", remote);
  await act(async () => { deliver("A", remote); });
  expect(getGlobal().itemStore[id]!.text).toBe("Note currently on the server");
  const backup = structuredClone(remote);
  backup.itemStore[id].text = "My note in the backup";
  backup_row.mockResolvedValue({ json: JSON.stringify(backup) });
  await act(async () => { save_backup_as_new(1); });
  expect(getGlobal().cloud_ba).toBe("B");
  const saved_copy = documents.get("B")!;
  expect(saved_copy.itemStore[id].text).toBe("My note in the backup");
  expect(getGlobal().itemStore[id]!.text).toBe("My note in the backup");
  await act(async () => { deliver("B", structuredClone(saved_copy)); });
  expect.soft(getGlobal().itemStore[id]!.text).toBe("My note in the backup");

  await edit_title("Recovered board");
  expect(documents.get("B")!.itemStore[id].text).toBe("My note in the backup");
});

test("a superseded save does not block following a remote change to the already saved board", async () => {
  const earlier = hold_next_save("A");
  await edit_title("First");
  await edit_title("Second");
  const saved = documents.get("A")!;
  await act(async () => { deliver("A", saved); });
  expect(saved.title).toBe("Second");
  expect(getGlobal().statusBar.type).toBe("done");

  // Another editor sees "Second" and changes it. Our first transaction has
  // not yet read the board, but all of this tab's edits have reached it.
  const theirs = { ...saved, title: "Third from another tab", last_updated: saved.last_updated + 1 };
  documents.set("A", theirs);
  await act(async () => { deliver("A", theirs); });
  await act(async () => { earlier.release(); });
  expect.soft(documents.get("A")?.title).toBe(theirs.title);
  expect.soft(getGlobal().title).toBe(theirs.title);
  expect(getGlobal().save_conflict).toBe("");
});

test("an older transaction failing after the latest edit was committed does not schedule a retry", async () => {
  const earlier = hold_next_save("A");
  await edit_title("First");
  await edit_title("Second");
  expect(documents.get("A")!.title).toBe("Second");
  // The transaction has committed, but its snapshot has not arrived.
  await act(async () => { earlier.fail(); });
  expect(has_pending_retry("A")).toBe(false);
  expect(getGlobal().statusBar.type).toBe("done");
  const theirs = { ...documents.get("A")!, title: "Third from another tab", last_updated: 9 };
  documents.set("A", theirs);
  await act(async () => { deliver("A", theirs); });
  expect(getGlobal().title).toBe(theirs.title);
  expect(getGlobal().save_conflict).toBe("");
});
