import { getGlobal, setGlobal } from "reactn";
import { State } from "reactn/default";
import { vi } from "vitest";
import { INITIAL_GLOBAL_STATE } from "../../Global/initializeGlobalState";
import { TGroupItem } from "../../Global/TGroupItem";
import { TItemId } from "../../Global/TItemId";
import { TKozaneItem } from "../../Global/TKozaneItem";
import { TWorldCoord } from "../../dimension/world_to_screen";
import { check_all_items } from "./check_all_items";
import { do_kozaneba_v3 } from "./do_kozaneba_v3";
import { do_kozaneba_v4 } from "./do_kozaneba_v4";
import { try_to_import_json } from "./try_to_import_json";

const id = (value: string) => value as TItemId;
const world = (x: number, y: number) => [x, y] as TWorldCoord;

const makeKozane = (
  value: string,
  position: TWorldCoord = world(0, 0)
): TKozaneItem => ({
  type: "kozane",
  id: id(value),
  text: `text of ${value}`,
  position,
  scale: 1,
});

const makeGroup = (
  value: string,
  items: string[],
  position: TWorldCoord = world(0, 0)
): TGroupItem => ({
  type: "group",
  id: id(value),
  text: `group ${value}`,
  position,
  items: items.map(id),
  scale: 1,
  isOpen: true,
});

const resetBoard = (partial: Partial<State> = {}) => {
  setGlobal({
    ...INITIAL_GLOBAL_STATE,
    drawOrder: [],
    itemStore: {},
    annotations: [],
    selected_items: [],
    trans_x: 0,
    trans_y: 0,
    scale: 1,
    fix_timestamp_for_test: 5_000_000_000_000,
    ...partial,
  } as State);
};

describe("check_all_items", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("returns true for empty arrays and when every element passes", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(check_all_items([], () => false, "never logged")).toBe(true);
    expect(
      check_all_items([1, 2, 3], (x) => typeof x === "number", "must be number")
    ).toBe(true);
    expect(errSpy).not.toHaveBeenCalled();
  });

  test("stops on the first failing element, logs error, and returns false", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const seen: unknown[] = [];
    const ok = check_all_items(
      ["a", 42, "b"],
      (x) => {
        seen.push(x);
        return typeof x === "string";
      },
      "expected string"
    );
    expect(ok).toBe(false);
    expect(seen).toEqual(["a", 42]);
    expect(errSpy).toHaveBeenCalledTimes(1);
    expect(errSpy).toHaveBeenCalledWith("expected string", 42);
  });
});

describe("try_to_import_json", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("returns false without alerting when text is not valid JSON", () => {
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
    expect(try_to_import_json("plain text line 1\nline 2")).toBe(false);
    expect(alertSpy).not.toHaveBeenCalled();
  });

  test("alerts and returns false for JSON with unknown format or version", () => {
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(
      try_to_import_json(JSON.stringify({ format: "Other", version: 4 }))
    ).toBe(false);
    expect(
      try_to_import_json(JSON.stringify({ format: "Kozaneba", version: 99 }))
    ).toBe(false);

    expect(alertSpy).toHaveBeenCalledTimes(2);
    expect(errSpy).toHaveBeenCalledTimes(2);
  });

  test("imports valid Kozaneba v3 JSON and returns true", () => {
    resetBoard({ trans_x: -40, trans_y: 25 });
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
    const json = JSON.stringify({
      format: "Kozaneba",
      version: 3,
      drawOrder: ["k1", "k2"],
      itemStore: {
        k1: makeKozane("k1", world(10, 20)),
        k2: makeKozane("k2", world(30, 40)),
      },
    });

    expect(try_to_import_json(json)).toBe(true);
    expect(alertSpy).not.toHaveBeenCalled();

    const g = getGlobal();
    expect(g.drawOrder).toHaveLength(1);
    const rootGroup = g.itemStore[g.drawOrder[0]!] as TGroupItem;
    expect(rootGroup.type).toBe("group");
    expect(rootGroup.position).toEqual([40, -25]);
    expect(rootGroup.items).toHaveLength(2);
    // v3 always allocates fresh ids rather than reusing "k1"/"k2"
    expect(rootGroup.items).not.toContain("k1");
    expect(rootGroup.items).not.toContain("k2");
    expect(g.itemStore[rootGroup.items[0]!]?.text).toBe("text of k1");
    expect(g.itemStore[rootGroup.items[1]!]?.text).toBe("text of k2");
  });

  test("alerts and returns false when v4 validation rejects invalid JSON", () => {
    resetBoard();
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const json = JSON.stringify({
      format: "Kozaneba",
      version: 4,
      drawOrder: [123],
      itemStore: {},
      annotation: [],
    });

    expect(try_to_import_json(json)).toBe(false);
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(errSpy).toHaveBeenCalled();
  });
});

describe("do_kozaneba_v3", () => {
  test("preserves nested groups and existing board items under fresh ids", () => {
    resetBoard({
      drawOrder: [id("k1")],
      itemStore: { k1: makeKozane("k1", world(100, 100)) },
      trans_x: -10,
      trans_y: 20,
    });

    do_kozaneba_v3({
      format: "Kozaneba",
      version: 3,
      drawOrder: [id("g1")],
      itemStore: {
        g1: makeGroup("g1", ["k1"], world(0, 0)),
        k1: { ...makeKozane("k1", world(5, -5)), text: "imported k1" },
      },
    });

    const g = getGlobal();
    // Existing k1 remains untouched
    expect(g.itemStore.k1?.text).toBe("text of k1");
    expect(g.drawOrder).toHaveLength(2);
    expect(g.drawOrder[0]).toBe("k1");

    const wrapper = g.itemStore[g.drawOrder[1]!] as TGroupItem;
    expect(wrapper.type).toBe("group");
    expect(wrapper.position).toEqual([10, -20]);
    const innerGroup = g.itemStore[wrapper.items[0]!] as TGroupItem;
    expect(innerGroup.type).toBe("group");
    expect(innerGroup.id).not.toBe("g1");
    const importedLeaf = g.itemStore[innerGroup.items[0]!] as TKozaneItem;
    expect(importedLeaf.id).not.toBe("k1");
    expect(importedLeaf.text).toBe("imported k1");
  });
});

describe("do_kozaneba_v4", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test.each([
    {
      name: "non-array drawOrder",
      payload: { format: "Kozaneba", version: 4, drawOrder: "k1", itemStore: {} },
    },
    {
      name: "non-string element in drawOrder",
      payload: {
        format: "Kozaneba",
        version: 4,
        drawOrder: [42],
        itemStore: {},
      },
    },
    {
      name: "non-object itemStore",
      payload: {
        format: "Kozaneba",
        version: 4,
        drawOrder: [],
        itemStore: "bad",
      },
    },
    {
      name: "item failing RTItem guard",
      payload: {
        format: "Kozaneba",
        version: 4,
        drawOrder: ["k1"],
        itemStore: { k1: { type: "kozane", id: "k1", text: 123 } },
      },
    },
    {
      name: "non-array annotation",
      payload: {
        format: "Kozaneba",
        version: 4,
        drawOrder: ["k1"],
        itemStore: { k1: makeKozane("k1") },
        annotation: "not-an-array",
      },
    },
  ])("rejects $name without mutating the board", ({ payload }) => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    resetBoard({
      drawOrder: [id("existing")],
      itemStore: { existing: makeKozane("existing") },
    });
    const before = getGlobal();

    const ok = do_kozaneba_v4(
      payload as unknown as Parameters<typeof do_kozaneba_v4>[0]
    );
    expect(ok).toBe(false);
    expect(errSpy).toHaveBeenCalled();
    expect(getGlobal().drawOrder).toEqual(before.drawOrder);
    expect(getGlobal().itemStore).toEqual(before.itemStore);
    expect(getGlobal().annotations).toEqual(before.annotations);
  });

  test("imports valid v4 JSON without annotation field and centers the group", () => {
    resetBoard({ trans_x: -50, trans_y: -30 });
    const ok = do_kozaneba_v4({
      format: "Kozaneba",
      version: 4,
      drawOrder: [id("k1"), id("k2")],
      itemStore: {
        k1: makeKozane("k1", world(10, 20)),
        k2: makeKozane("k2", world(30, 60)),
      },
    } as unknown as Parameters<typeof do_kozaneba_v4>[0]);

    expect(ok).toBe(true);
    const g = getGlobal();
    expect(g.drawOrder).toHaveLength(1);
    const pastedGroup = g.itemStore[g.drawOrder[0]!] as TGroupItem;
    expect(pastedGroup.type).toBe("group");
    expect(pastedGroup.position).toEqual([50, 30]);
    expect(pastedGroup.items).toEqual(["k1", "k2"]);
    // Midpoint (20, 40) subtracted during normalize_group_position
    expect(g.itemStore.k1?.position).toEqual([-10, -20]);
    expect(g.itemStore.k2?.position).toEqual([10, 20]);
    expect(g.annotations).toEqual([]);
  });
});
