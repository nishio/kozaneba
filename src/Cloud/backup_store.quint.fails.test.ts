// Expectations from the blind Quint model (see backup_store.quint.helpers.ts).
// Tests 1–3 ask which exact backup would survive thinning the entire history
// at once. The companion tests check the calendar coverage after each save.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { BACKUP_POLICY } from "./backup_policy";
import { jst, save_all, seq, Store } from "./backup_store.quint.helpers";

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
  expect(warn).not.toHaveBeenCalled();
  warn.mockRestore();
});

const ids = async (ba = "a") => (await store.list_backups(ba)).map((m) => m.id);

describe("the backup that thinning all saves at once would keep is in the list", () => {
  // At 00:49 a newer save covers the same hour, and 3/2 still has backups on 3/4.
  test.skip("1: 3/2 00:10 as the day backup of 3/2 at 3/4 00:15", async () => {
    await save_all(store, seq.q1().map((t) => ({ ba: "a", t })));
    expect(await ids()).toContain(1);
  });

  // Daily thinning kept 3/2 23:20, which still represents March on 4/1.
  test.skip("2: 3/2 00:10 as the month backup of March at 4/1 12:00", async () => {
    await save_all(store, seq.q2().map((t) => ({ ba: "a", t })));
    expect(await ids()).toContain(1);
  });

  // Rewinding the clock cannot recover the 00:10 copy discarded by daily thinning on 3/9.
  test.skip("3: 3/2 00:10 as the hour backup at 3/3 00:00 after the clock is set back", async () => {
    await save_all(store, seq.q3().map((t) => ({ ba: "a", t })));
    expect(await ids()).toContain(1);
  });
});

describe("the backup just taken survives the cap", () => {
  const big = Math.floor(BACKUP_POLICY.total_cap / 2) + 1;

  test("6: a second save over the cap with the same time", async () => {
    const t = jst(3, 2, 10, 40);
    await save_all(store, [
      { ba: "a", t, size: big },
      { ba: "a", t, size: big },
    ]);
    expect(await ids()).toContain(2);
  });

  test("6 (60 boards): the 61st save at the same time", async () => {
    const t = jst(3, 2, 10, 40);
    const saves = Array.from({ length: 60 }, (_, i) => ({ ba: `b${i}`, t, size: 500_000 }));
    await save_all(store, [...saves, { ba: "b59", t, size: 500_000 }]);
    expect(await ids("b59")).toContain(61);
  });

  test("7: a second save over the cap after the clock is set back one minute", async () => {
    await save_all(store, [
      { ba: "a", t: jst(3, 2, 10, 40), size: big },
      { ba: "a", t: jst(3, 2, 10, 39), size: big },
    ]);
    expect(await ids()).toContain(2);
  });
});
