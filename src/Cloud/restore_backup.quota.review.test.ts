import { getGlobal, setGlobal } from "reactn";
import { afterEach, expect, test, vi } from "vitest";
import { INITIAL_GLOBAL_STATE } from "../Global/initializeGlobalState";
import { RTKozaneItem } from "../Global/TKozaneItem";
import { add_backup, get_backup_doc, list_backups, local_db } from "./backup_store";
import { restore_backup } from "./restore_backup";

vi.mock("dexie", async () => ({
  default: (await import("./backup_store.quint.helpers")).FakeDexie,
}));
vi.mock("./init_firebase", () => ({ auth: { onAuthStateChanged: vi.fn() }, db: {} }));
vi.mock("firebaseui", () => ({ auth: { AuthUI: class {} } }));
vi.mock("../initSentry", () => ({ Sentry: { captureMessage: vi.fn() } }));
vi.mock("../utils/fit_to_contents", () => ({ fit_to_contents: () => ({}) }));

afterEach(() => {
  vi.restoreAllMocks();
});

test("Load keeps the current text when the device cannot save the copy needed to undo it", async () => {
  const ba = "quota-review";
  const current = RTKozaneItem.check({
    id: "note", type: "kozane", position: [0, 0], scale: 1, text: "edited text",
  });
  const old = { ...current, text: "older text" };
  await add_backup(ba, { itemStore: { note: old }, drawOrder: [old.id], last_updated: 1 });
  const [source] = await list_backups(ba);
  const sourceId = source!.id;
  expect(await get_backup_doc(sourceId)).toMatchObject({ itemStore: { note: old } });
  await setGlobal({
    ...INITIAL_GLOBAL_STATE,
    cloud_ba: ba,
    itemStore: { note: current },
    drawOrder: [current.id],
    last_updated: 2,
  });

  const add = vi.spyOn(local_db.backup, "add").mockRejectedValue(
    new DOMException("The device is full", "QuotaExceededError")
  );
  vi.spyOn(console, "warn").mockImplementation(() => {});
  // A failed restore may report the error by rejecting or by returning false.
  await Promise.allSettled([restore_backup(sourceId)]);

  expect(add).toHaveBeenCalled();
  expect((await list_backups(ba)).map((row) => row.id)).toEqual([sourceId]);
  expect(getGlobal().itemStore.note).toMatchObject({ text: current.text });
});
