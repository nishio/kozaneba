import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { setGlobal } from "reactn";
import { afterEach, expect, test, vi } from "vitest";
import { LocalChangeWatcher } from "../App/LocalChangeWatcher";
import { BackupList } from "../Dialog/BackupList";
import { INITIAL_GLOBAL_STATE } from "../Global/initializeGlobalState";
import { date_to_str } from "../utils/date_to_str";
import * as store from "./backup_store";
import { read_doc } from "./FirestoreIO";
import { note_server_version } from "./sync_version";

const server = vi.hoisted(() => {
  const version = Date.UTC(2026, 2, 2, 10, 30) + 1;
  // The board this tab is based on. A save writes only over the same document.
  const s = { version, doc: undefined as unknown, transaction: { get: async () => ({}), set: vi.fn() } };
  s.transaction.get = async () => ({ exists: true, data: () => s.doc });
  return s;
});
vi.mock("dexie", async () => ({
  default: (await import("./backup_store.quint.helpers")).FakeDexie,
}));
vi.mock("./init_firebase", () => ({
  auth: { currentUser: { uid: "owner" }, onAuthStateChanged() {} },
  db: {
    collection: () => ({ doc: () => ({}) }),
    runTransaction: (write: (t: typeof server.transaction) => Promise<void>) =>
      write(server.transaction),
  },
}));
vi.mock("firebaseui", () => ({ auth: { AuthUI: class {} } }));
vi.mock("../API/KozanebaAPI", async () => ({ kozaneba: await import("../API/constants") }));
vi.mock("../utils/fit_to_contents", () => ({ fit_to_contents: () => ({}) }));

const at = (hour: number, minute = 0) => Date.UTC(2026, 2, 2, hour, minute);
const board = (text: string, version: number) => ({
  itemStore: {
    k: { id: "k", type: "kozane", position: [0, 0], scale: 1, text },
    pad: { id: "pad", type: "kozane", position: [0, 100], scale: 1, text: "x".repeat(498_000) },
  },
  drawOrder: ["k", "pad"],
  last_updated: version,
  writers: ["owner"],
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test("Load can be undone after its autosave when other boards fill the backup store", async () => {
  const target = board("earlier contents", at(10, 30));
  const current = board("contents before Load", server.version);
  // Sixty copies fit in the real 30M-character budget. The 61st does not.
  for (let i = 0; i < 56; i++) await store.add_backup(`other-${i}`, target, at(8));
  await store.add_backup("A", target, at(10, 30));
  await store.add_backup("B", board("first B contents", at(11)), at(11));
  // The clock is set back once. The user then edits B and A in that order.
  await store.add_backup("B", board("second B contents", at(11) + 1), at(9));
  await store.add_backup("A", current, at(10));
  expect(await store.list_backups("A")).toHaveLength(2);
  expect(await store.list_backups("B")).toHaveLength(2);

  vi.spyOn(Date, "now").mockReturnValue(at(10, 1));
  const saves = vi.spyOn(store, "add_backup");
  server.doc = current;
  note_server_version("A", current);
  await setGlobal({
    ...INITIAL_GLOBAL_STATE, ...read_doc(current).state, cloud_ba: "A", language: "en",
  });
  render(<><LocalChangeWatcher /><BackupList /></>);
  await userEvent.click(screen.getByText("Restore from backups on this device"));
  const row = await screen.findByText(date_to_str(at(10, 30), true), { exact: false });
  await userEvent.click(within(row).getByRole("button", { name: "Load" }));
  await screen.findByTestId("backup-restored");
  await waitFor(() => expect(server.transaction.set).toHaveBeenCalledWith(
    expect.anything(), expect.objectContaining({
      itemStore: expect.objectContaining({ k: expect.objectContaining({ text: "earlier contents" }) }),
    })
  ));
  // save() starts its local backup without awaiting it. Let its pruning finish.
  await Promise.all(saves.mock.results.map((result) => result.value));

  const rows = await store.list_backups("A");
  const docs = await Promise.all(rows.map((m) => store.get_backup_doc(m.id)));
  expect(docs.map((doc) => doc?.itemStore.k.text)).toContain("contents before Load");
});
