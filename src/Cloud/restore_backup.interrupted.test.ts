import { getGlobal, setGlobal } from "reactn";
import { afterEach, expect, test, vi } from "vitest";
import { INITIAL_GLOBAL_STATE } from "../Global/initializeGlobalState";
import { RTKozaneItem } from "../Global/TKozaneItem";
import * as store from "./backup_store";
import { restore_backup } from "./restore_backup";

vi.mock("dexie", async () => ({
  default: (await import("./backup_store.quint.helpers")).FakeDexie,
}));
vi.mock("./init_firebase", () => ({ auth: { onAuthStateChanged() {} }, db: {} }));
vi.mock("firebaseui", () => ({ auth: { AuthUI: class {} } }));
vi.mock("../initSentry", () => ({ Sentry: { captureMessage: vi.fn() } }));
vi.mock("../utils/fit_to_contents", () => ({ fit_to_contents: () => ({}) }));

afterEach(() => {
  vi.restoreAllMocks();
});

const signal = () => {
  let notify!: () => void;
  const wait = new Promise<void>((resolve) => { notify = resolve; });
  return { wait, notify };
};

test("a row from the previous Ba cannot be loaded in the current Ba", async () => {
  const id = await store.add_backup("previous", { itemStore: {}, drawOrder: [], last_updated: 1 });
  await setGlobal({ ...INITIAL_GLOBAL_STATE, cloud_ba: "current", last_updated: 7 });
  expect(await restore_backup(id!)).toBe(false);
  expect(await store.list_backups("current")).toEqual([]);
  expect(getGlobal().last_updated).toBe(7);
});

test.each([
  { change: "a different Ba opens while the selected backup is being read", nextBa: "B", nextVersion: 2 },
  { change: "the same Ba is edited while the undo copy is being saved", nextBa: "A", nextVersion: 3 },
])("Load preserves the current text when $change", async ({ nextBa, nextVersion }) => {
  const note = RTKozaneItem.check({
    id: "note", type: "kozane", position: [0, 0], scale: 1, text: "current text",
  });
  const selectedId = await store.add_backup("A", {
    itemStore: { note: { ...note, text: "older version" } }, drawOrder: [note.id], last_updated: 1,
  });
  await setGlobal({
    ...INITIAL_GLOBAL_STATE, cloud_ba: "A", itemStore: { note }, drawOrder: [note.id], last_updated: 2,
  });

  const started = signal();
  const resume = signal();
  const hold = async <T>(work: Promise<T>) => {
    const result = await work;
    started.notify();
    await resume.wait;
    return result;
  };
  if (nextBa === "B") {
    const read = store.get_backup_doc;
    vi.spyOn(store, "get_backup_doc").mockImplementationOnce((id) => hold(read(id)));
  } else {
    const write = store.add_backup;
    vi.spyOn(store, "add_backup").mockImplementationOnce((...args) => hold(write(...args)));
  }

  const loading = restore_backup(selectedId!);
  await started.wait;
  const updated = { ...note, text: "contents after the change" };
  await setGlobal({ cloud_ba: nextBa, last_updated: nextVersion, itemStore: { note: updated } });
  resume.notify();
  expect(await loading).toBe(false);
  expect(getGlobal()).toMatchObject({
    cloud_ba: nextBa, last_updated: nextVersion, itemStore: { note: updated },
  });
});
