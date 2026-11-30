// What the current code does with the sequences of the blind Quint model
// (see backup_store.quint.helpers.ts). These pass on main after #147.
// The same sequences with the expectation of the Quint model are in
// backup_store.quint.fails.test.ts (they fail on main).
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { BACKUP_POLICY } from "./backup_policy";
import { fmt, jst, save_all, seq, Store } from "./backup_store.quint.helpers";

vi.mock("dexie", async () => ({
  default: (await import("./backup_store.quint.helpers")).FakeDexie,
}));

let tz: string | undefined;
beforeAll(() => {
  tz = process.env.TZ;
  process.env.TZ = "Asia/Tokyo";
});
afterAll(() => {
  if (tz === undefined) delete process.env.TZ;
  else process.env.TZ = tz;
});

let store: Store;
let warn: ReturnType<typeof vi.spyOn>;
beforeEach(async () => {
  vi.resetModules();
  store = await import("./backup_store");
  warn = vi.spyOn(console, "warn");
});
afterEach(() => {
  // add_backup swallows errors with console.warn; none is expected here
  expect(warn).not.toHaveBeenCalled();
  warn.mockRestore();
});

const ids = async (ba = "a") => (await store.list_backups(ba)).map((m) => m.id);
const times = async (ba = "a") => (await store.list_backups(ba)).map((m) => fmt(m.saved_at));
const local_dates = async (ba = "a") =>
  (await store.list_backups(ba)).map((m) => {
    const d = new Date(m.saved_at);
    return `${d.getMonth() + 1}/${d.getDate()}`;
  });

describe("the fake Dexie behaves like the parts of IndexedDB the store uses", () => {
  test("ids are given in the order of adding and the list is newest first", async () => {
    await save_all(store, [
      { ba: "a", t: jst(3, 2, 0, 0) },
      { ba: "b", t: jst(3, 2, 0, 1) },
      { ba: "a", t: jst(3, 2, 0, 2) },
    ]);
    expect(await ids("a")).toEqual([3, 1]);
    expect(await ids("b")).toEqual([2]);
    expect(await store.get_backup_doc(3)).toMatchObject({ last_updated: 2 });
  });
});

describe("fixed on main by #147 (B: the backup taken last is kept)", () => {
  test("4: the 21st save with the same time as 20 others is in the list", async () => {
    await save_all(store, seq.q4().map((t) => ({ ba: "a", t })));
    expect(await ids()).toContain(21);
  });

  test("5: a save after the clock is set back below 20 newer ones is in the list", async () => {
    await save_all(store, seq.q5().map((t) => ({ ba: "a", t })));
    expect(await ids()).toContain(21);
  });
});

describe("still on main: what the code does (and what the Lean model checks)", () => {
  test("1: the 3/2 00:10 backup is gone after 22 saves, but 3/2 still has backups", async () => {
    await save_all(store, seq.q1().map((t) => ({ ba: "a", t })));
    expect(await ids()).not.toContain(1); // deleted at the 21st save
    expect(await local_dates()).toContain("3/2"); // the day is covered (Lean T8)
    // ids 22..3 (id 2, 00:30, goes at the 22nd save: same UTC hour as newer ones)
    expect(await ids()).toEqual(Array.from({ length: 20 }, (_, i) => 22 - i));
  });

  test("2: the 3/2 00:10 backup is gone at 4/1 12:00, but March still has backups", async () => {
    await save_all(store, seq.q2().map((t) => ({ ba: "a", t })));
    expect(await ids()).not.toContain(1);
    expect(await times()).toContain("3/2 23:20"); // the month is covered by the day backup
  });

  test("3: after the clock goes back to 3/3 00:00, 3/2 00:10 is gone but 3/2 23:20 is there", async () => {
    await save_all(store, seq.q3().map((t) => ({ ba: "a", t })));
    expect(await ids()).not.toContain(1);
    expect(await ids()).toContain(2);
    expect(await ids()).toContain(22);
  });

  // size: over half the cap each, so two of them exceed the cap
  const big = Math.floor(BACKUP_POLICY.total_cap / 2) + 1;

  test("6: over the cap with the same time, the earlier save is kept and the last one is deleted", async () => {
    const t = jst(3, 2, 10, 40);
    await save_all(store, [
      { ba: "a", t, size: big },
      { ba: "a", t, size: big },
    ]);
    expect(await ids()).toEqual([1]); // the newest by saved_at (first in id order) is protected (Lean C1)
  });

  test("6 (60 boards): after 60 boards of 500,000 characters, saving the last board again at the same time deletes that save", async () => {
    const t = jst(3, 2, 10, 40);
    const saves = Array.from({ length: 60 }, (_, i) => ({ ba: `b${i}`, t, size: 500_000 }));
    await save_all(store, [...saves, { ba: "b59", t, size: 500_000 }]);
    expect(await ids("b59")).toEqual([60]);
    for (let i = 0; i < 59; i++) expect(await ids(`b${i}`)).toEqual([i + 1]);
  });

  test("7: over the cap after the clock is set back, the earlier save is kept and the last one is deleted", async () => {
    await save_all(store, [
      { ba: "a", t: jst(3, 2, 10, 40), size: big },
      { ba: "a", t: jst(3, 2, 10, 39), size: big },
    ]);
    expect(await ids()).toEqual([1]);
  });
});
