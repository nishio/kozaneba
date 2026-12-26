import { getGlobal, setGlobal } from "reactn";
import { afterEach, expect, test, vi } from "vitest";
import { INITIAL_GLOBAL_STATE } from "../Global/initializeGlobalState";
import { RTKozaneItem } from "../Global/TKozaneItem";
import type { FakeDexie } from "./backup_store.quint.helpers";
import * as firstTab from "./backup_store";
import { restore_backup } from "./restore_backup";
import { state_to_docdate } from "./state_to_docdate";

// The two tabs have separate store modules and open the same IndexedDB tables.
const tables = vi.hoisted(() => ({} as FakeDexie["tables"]));
vi.mock("dexie", async () => {
  const { FakeDexie } = await import("./backup_store.quint.helpers");
  return { default: class extends FakeDexie { tables = tables; } };
});
vi.mock("./init_firebase", () => ({ auth: { onAuthStateChanged() {} }, db: {} }));
vi.mock("firebaseui", () => ({ auth: { AuthUI: class {} } }));
vi.mock("../initSentry", () => ({ Sentry: { captureMessage: vi.fn() } }));
vi.mock("../utils/fit_to_contents", () => ({ fit_to_contents: () => ({}) }));

afterEach(() => {
  vi.restoreAllMocks();
});

test("the pre-load text survives backups of the server version and of another Ba in a second tab", async () => {
  const note = RTKozaneItem.check({
    id: "note", type: "kozane", position: [0, 0], scale: 1, text: "text before Load",
  });
  const clock = vi.spyOn(Date, "now").mockReturnValue(1_000);
  const selected = { ...note, text: "selected version" };
  const selectedId = await firstTab.add_backup("A", {
    itemStore: { note: selected }, drawOrder: [note.id], last_updated: 1,
  });
  await setGlobal({
    ...INITIAL_GLOBAL_STATE, cloud_ba: "A", itemStore: { note }, drawOrder: [note.id], last_updated: 2,
  });
  clock.mockReturnValue(2_000);
  expect(await restore_backup(selectedId!)).toBe(true);
  const [undo] = await firstTab.list_backups("A");
  expect(await firstTab.get_backup_doc(undo!.id)).toMatchObject({ itemStore: { note } });

  clock.mockReturnValue(3_000);
  const uploaded = state_to_docdate(getGlobal());
  expect(uploaded.itemStore.note.text).toBe(selected.text);
  await firstTab.add_backup("A", uploaded);

  vi.resetModules();
  const secondTab = await import("./backup_store");
  expect(secondTab.local_db).not.toBe(firstTab.local_db);
  const { BACKUP_POLICY } = await import("./backup_policy");
  clock.mockReturnValue(4_000);
  // Every row exceeds this limit. Only protected rows can survive.
  BACKUP_POLICY.total_cap = 1;
  // set_up_read_subscription calls this when a writable Ba follows a server edit.
  const receivedId = await secondTab.backup_if_enabled("A", uploaded);
  expect(receivedId).toEqual(expect.any(Number));
  const otherId = await secondTab.add_backup("B", uploaded);
  expect(otherId).toEqual(expect.any(Number));
  const kept = (await secondTab.list_backups("A")).map((row) => row.id);
  expect(kept).toContain(receivedId);
  expect(kept).toContain(undo!.id);
  expect(kept).not.toContain(selectedId);
  expect(await secondTab.get_backup_doc(undo!.id)).toMatchObject({ itemStore: { note } });
});
