import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getGlobal, setGlobal } from "reactn";
import { afterEach, expect, test, vi } from "vitest";
import { constants } from "../API/constants";
import { BACKUP_POLICY } from "../Cloud/backup_policy";
import { add_backup, get_backup_doc, list_backups } from "../Cloud/backup_store";
import { read_doc } from "../Cloud/FirestoreIO";
import { state_to_docdate } from "../Cloud/state_to_docdate";
import { INITIAL_GLOBAL_STATE } from "../Global/initializeGlobalState";
import { BackupList } from "./BackupList";

vi.mock("dexie", async () => ({
  default: (await import("../Cloud/backup_store.quint.helpers")).FakeDexie,
}));
vi.mock("../Cloud/init_firebase", () => ({ auth: { onAuthStateChanged() {} }, db: {} }));
vi.mock("firebaseui", () => ({ auth: { AuthUI: class {} } }));
vi.mock("../utils/fit_to_contents", () => ({ fit_to_contents: () => ({}) }));

const board = (count: number) => {
  const drawOrder = Array.from({ length: count }, (_, i) => `k${i}`);
  const itemStore = Object.fromEntries(drawOrder.map((id) => [id, {
    type: "kozane", id, text: id, position: [0, 0], scale: 1,
  }]));
  const state = read_doc({ itemStore, drawOrder, last_updated: count }).state;
  return state_to_docdate({ ...getGlobal(), ...state });
};

const originalCap = BACKUP_POLICY.total_cap;
const originalBackupSetting = constants.to_make_local_backup;
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  BACKUP_POLICY.total_cap = originalCap;
  constants.to_make_local_backup = originalBackupSetting;
});

test("a second Load at the same timestamp offers the contents from immediately before it", async () => {
  const ba = "same-time-restores";
  const t = Date.UTC(2026, 2, 2, 1, 40);
  const clock = vi.spyOn(Date, "now").mockReturnValue(t + 60_000);
  await setGlobal({ ...INITIAL_GLOBAL_STATE, cloud_ba: ba, language: "en" });
  const first = board(1);
  const second = board(2);
  // Both versions fit. Each Load adds an undo copy and evicts an older row.
  BACKUP_POLICY.total_cap = JSON.stringify(first).length + JSON.stringify(second).length;
  await add_backup(ba, first, t);
  await add_backup(ba, second, t);
  // Turning off automatic local backups still allows Load to take its undo copy.
  constants.to_make_local_backup = false;
  render(<BackupList />);
  await userEvent.click(screen.getByText("Restore from backups on this device"));

  const load = async (row: HTMLElement) => {
    await userEvent.click(within(row).getByRole("button", { name: "Load" }));
  };
  await load(await screen.findByText(/\(1 item,/));
  expect(getGlobal().drawOrder).toEqual(["k0"]);
  await screen.findByText(/\(0 items,/); // first Load refreshed the list with its undo copy
  expect(screen.queryByText(/\(1 item,/)).toBeNull();

  clock.mockReturnValue(t + 120_000);
  await load(screen.getByText(/\(2 items,/));
  expect(getGlobal().drawOrder).toEqual(["k0", "k1"]);
  const undo = (await list_backups(ba)).find((m) => m.n_items === 1);
  expect(undo).toBeDefined();
  expect(await get_backup_doc(undo!.id)).toMatchObject({ drawOrder: ["k0"] });

  await load(await screen.findByText(/\(1 item,/));
  expect(getGlobal().drawOrder).toEqual(["k0"]);
});
