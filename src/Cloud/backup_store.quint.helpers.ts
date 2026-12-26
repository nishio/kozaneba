// Shared by backup_store.quint.test.ts and backup_store.quint.fails.test.ts.
// The sequences come from a blind Quint model of the backup policy (written
// from the source before PR #147, without the Lean results). These tests run
// them through the real `add_backup` -> `prune` -> `list_backups` of
// backup_store.ts; only Dexie is replaced by the in-memory FakeDexie below
// (rows are returned in primary-key order, as IndexedDB does).

type Row = Record<string, unknown> & { id?: number };

class FakeTable {
  rows = new Map<number, Row>();
  next = 1;
  constructor(readonly auto: boolean) {}
  sorted(): Row[] {
    return [...this.rows.keys()].sort((a, b) => a - b).map((k) => ({ ...this.rows.get(k)! }));
  }
  async add(obj: Row) {
    const id = this.auto ? this.next++ : (obj.id as number);
    if (this.rows.has(id)) throw new Error(`duplicate key ${id}`);
    this.rows.set(id, { ...obj, id });
    return id;
  }
  where(field: string) {
    return {
      equals: (v: unknown) => ({
        toArray: async () => this.sorted().filter((r) => r[field] === v),
      }),
    };
  }
  async toArray() {
    return this.sorted();
  }
  async bulkDelete(ids: number[]) {
    ids.forEach((i) => this.rows.delete(i));
  }
  async get(id: number) {
    const r = this.rows.get(id);
    return r === undefined ? undefined : { ...r };
  }
}

export class FakeDexie {
  tables: Record<string, FakeTable> = {};
  constructor(_name: string) {}
  version(_n: number) {
    return {
      stores: (spec: Record<string, string>) => {
        for (const [name, s] of Object.entries(spec)) {
          if (this.tables[name] === undefined) this.tables[name] = new FakeTable(s.startsWith("++"));
        }
        return { upgrade: () => undefined };
      },
    };
  }
  table(name: string) {
    return this.tables[name];
  }
  transaction(_mode: string, ...args: unknown[]) {
    const fn = args[args.length - 1] as () => Promise<void>;
    return Promise.resolve().then(fn);
  }
}

export const MIN = 60 * 1000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

// a board document whose JSON is exactly `size` characters
export const doc_of_size = (size: number, tag: number) => {
  const base = { itemStore: {}, last_updated: tag, pad: "" };
  const n = size - JSON.stringify(base).length;
  if (n < 0) throw new Error("size too small");
  return { ...base, pad: "x".repeat(n) };
};

// Asia/Tokyo wall clock -> ms (JST has no DST)
export const jst = (month: number, day: number, h: number, m: number) =>
  Date.UTC(2026, month - 1, day, h - 9, m);

export const fmt = (t: number) => {
  const d = new Date(t);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(
    d.getMinutes()
  ).padStart(2, "0")}`;
};

export type Store = typeof import("./backup_store");

// save each (board, time, size) in order; ids are 1, 2, ... in this order
export const save_all = async (
  store: Store,
  saves: { ba: string; t: number; size?: number }[]
) => {
  let tag = 0;
  for (const s of saves) {
    await store.add_backup(s.ba, doc_of_size(s.size ?? 120, tag++), s.t);
  }
};

// minute-by-minute times
export const every_minute = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => from + i * MIN);

// The Quint sequences (numbers as in the blind report, RESULT-blind.md).
export const seq = {
  // 1: 3/2 00:10, 3/2 00:30-00:49 every minute, 3/4 00:15
  q1: () => [jst(3, 2, 0, 10), ...every_minute(jst(3, 2, 0, 30), 20), jst(3, 4, 0, 15)],
  // 2: 3/2 00:10 and 23:20, 3/9 00:00-00:18 every minute, 4/1 12:00
  q2: () => [
    jst(3, 2, 0, 10),
    jst(3, 2, 23, 20),
    ...every_minute(jst(3, 9, 0, 0), 19),
    jst(4, 1, 12, 0),
  ],
  // 3: the first 21 saves of 2, then the clock is set back to 3/3 00:00
  q3: () => [...seq.q2().slice(0, 21), jst(3, 3, 0, 0)],
  // 4: 21 saves with the same time
  q4: () => Array.from({ length: 21 }, () => jst(3, 2, 0, 30)),
  // 5: 3/2 00:30-00:49 every minute, then the clock is set back to 00:20
  q5: () => [...every_minute(jst(3, 2, 0, 30), 20), jst(3, 2, 0, 20)],
};
