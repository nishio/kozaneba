import { getGlobal, setGlobal } from "reactn";
import { State } from "reactn/default";
import { vi } from "vitest";
import { INITIAL_GLOBAL_STATE } from "../Global/initializeGlobalState";
import { TItem } from "../Global/TItem";
import { TItemId } from "../Global/TItemId";
import { TGroupItem } from "../Global/TGroupItem";
import { TWorldCoord } from "../dimension/world_to_screen";

// The procedures that a blind Quint model of f531c54 reported (2026-11-30),
// replayed against the current main with the same boards and inputs as the
// blind writer's Node replays. All of these were fixed after f531c54:
//   1. edit a kozane into two lines -> orphan in itemStore      (#135)
//   2. a selection dropped into a nested group lands off by the
//      ancestors' offset                                          (#145)
//   3. onGroupMouseUp receives a drop of a group (or a selection
//      holding it) onto its own child group -> cycle               (#136)
// Each test fails on f531c54 and passes on main.

vi.mock("../API/redraw", () => ({ redraw: vi.fn() }));
vi.mock("../initSentry", () => ({ Sentry: { captureMessage: vi.fn() } }));
vi.mock("firebaseui", () => ({ auth: { AuthUI: vi.fn() } }));
vi.mock("../Cloud/init_firebase", () => ({
  db: {},
  auth: { onAuthStateChanged: vi.fn(), currentUser: null },
}));
vi.mock("./fast_drag_manager", () => ({
  reset_target: vi.fn(),
  set_target: vi.fn(),
  is_dragged: () => true,
  pointer_id_of: () => undefined,
  release_pointer_capture: vi.fn(),
  get_dragging_element: () => null,
}));

import { replace_multiple_kozane } from "../utils/add_multiple_kozane";
import { onSelectionMouseDown } from "./mouseEventMamager";
import { onCanvasMouseUp } from "./onCanvasMouseUp";
import { onGroupMouseUp } from "./onGroupMouseUp";

const id = (v: string) => v as TItemId;
const world = (x: number, y: number) => [x, y] as TWorldCoord;
const kz = (v: string, x: number, y: number): TItem => ({
  type: "kozane",
  id: id(v),
  text: v,
  position: world(x, y),
  scale: 1,
});
const gr = (v: string, x: number, y: number, items: string[], text = ""): TItem => ({
  type: "group",
  id: id(v),
  text,
  position: world(x, y),
  items: items.map(id),
  scale: 1,
  isOpen: true,
});
const setBoard = (drawOrder: string[], items: TItem[], extra: Partial<State> = {}) =>
  setGlobal({
    ...INITIAL_GLOBAL_STATE,
    scale: 1,
    trans_x: 0,
    trans_y: 0,
    drawOrder: drawOrder.map(id),
    itemStore: Object.fromEntries(items.map((x) => [x.id, x])),
    selected_items: [],
    is_selected: false,
    selectionRange: { top: 0, left: 0, width: 0, height: 0 },
    mouseState: "",
    drag_target: "",
    dragstart_position: world(0, 0),
    ...extra,
  } as unknown as State);

// every item is placed exactly once (drawOrder or one group's items), nothing
// points at a missing id, and everything is reachable from drawOrder
const expectWellFormed = (s: State) => {
  const placements: string[] = [...s.drawOrder];
  Object.values(s.itemStore).forEach((x) => {
    if (x.type === "group") placements.push(...x.items);
  });
  placements.forEach((p) => expect(s.itemStore[p as TItemId]).toBeDefined());
  expect([...placements].sort()).toEqual(Object.keys(s.itemStore).sort());
  const seen = new Set<string>();
  const visit = (x: string) => {
    if (seen.has(x)) return;
    seen.add(x);
    const item = s.itemStore[x as TItemId];
    if (item?.type === "group") item.items.forEach(visit);
  };
  s.drawOrder.forEach(visit);
  expect([...seen].sort()).toEqual(Object.keys(s.itemStore).sort());
};

// world position of every kozane: sum of local positions along the chain
const notePositions = (s: State) => {
  const out: Record<string, [number, number]> = {};
  const visit = (x: string, [ox, oy]: [number, number]) => {
    const item = s.itemStore[x as TItemId]!;
    const p: [number, number] = [ox + item.position[0], oy + item.position[1]];
    if (item.type === "group") item.items.forEach((c) => visit(c, p));
    else out[x] = p;
  };
  s.drawOrder.forEach((x) => visit(x, [0, 0]));
  return out;
};

const pointer = (x: number, y: number) =>
  ({
    pointerId: 1,
    pointerType: "mouse",
    button: 0,
    clientX: x,
    clientY: y,
    currentTarget: null,
    stopPropagation: () => {},
    preventDefault: () => {},
  }) as unknown as Parameters<typeof onCanvasMouseUp>[0];

describe("blind Quint, procedure 1: edit a kozane into two lines", () => {
  test("a top-level kozane leaves no orphan", () => {
    setBoard(["k", "other"], [kz("k", 0, 0), kz("other", 100, 0)], {
      clicked_target: id("k"),
      dialog: "EditKozane",
    } as Partial<State>);
    replace_multiple_kozane("before\nafter");
    const s = getGlobal();
    expect(s.itemStore[id("k")]).toBeUndefined();
    expectWellFormed(s);
  });

  test("a kozane inside a group leaves no orphan", () => {
    setBoard(["G"], [gr("G", 0, 0, ["k", "other"], "G"), kz("k", 0, 0), kz("other", 100, 0)], {
      clicked_target: id("k"),
      dialog: "EditKozane",
    } as Partial<State>);
    replace_multiple_kozane("before\nafter");
    const s = getGlobal();
    expect(s.itemStore[id("k")]).toBeUndefined();
    expectWellFormed(s);
  });
});

describe("blind Quint, procedure 2: a selection dropped into a nested group", () => {
  // same board as quint/tools/replay-selection.cjs (nested = true)
  const board = (count: 1 | 2) => {
    const selected = count === 1 ? ["a"] : ["a", "b"];
    const items = [
      kz("a", -320, 20),
      kz("inside", 0, 0),
      kz("beside", -40, 0),
      kz("outside", -100, -300),
      gr("target", 40, 0, ["inside"]),
      gr("outer", 100, 0, ["beside", "target"]),
    ];
    if (count === 2) items.push(kz("b", -280, 20));
    setBoard([...selected, "outside", "outer"], items, {
      selected_items: selected.map(id),
      is_selected: true,
      selectionRange: { left: 170, top: 410, width: count === 1 ? 20 : 60, height: 20 },
    } as Partial<State>);
    return selected;
  };
  const dropOnTarget = (down: [number, number], up: [number, number]) => {
    document.elementFromPoint = () => document.getElementById("group-target");
    const el = document.createElement("div");
    el.id = "group-target";
    document.body.appendChild(el);
    try {
      onSelectionMouseDown(pointer(...down) as never);
      expect(getGlobal().drag_target).toBe("selection");
      onCanvasMouseUp(pointer(...up));
    } finally {
      el.remove();
    }
  };

  test("one kozane lands at before + pointer movement (blind: expected 140, got 240)", () => {
    board(1);
    const before = notePositions(getGlobal());
    dropOnTarget([180, 420], [640, 400]);
    const s = getGlobal();
    expect((s.itemStore[id("target")] as TGroupItem).items).toEqual(["inside", "a"]);
    const after = notePositions(s);
    expect(after.a).toEqual([before.a![0] + 460, before.a![1] - 20]);
    expect(after.a).toEqual([140, 0]);
    for (const k of ["inside", "beside", "outside"]) expect(after[k]).toEqual(before[k]);
    expectWellFormed(s);
  });

  test("two kozane land at before + pointer movement (blind: expected 120/160, got 220/260)", () => {
    board(2);
    dropOnTarget([200, 420], [640, 400]);
    const after = notePositions(getGlobal());
    expect(after.a).toEqual([120, 0]);
    expect(after.b).toEqual([160, 0]);
    expect(after.inside).toEqual([140, 0]);
    expect(after.beside).toEqual([60, 0]);
  });
});

describe("blind Quint, procedure 3: onGroupMouseUp on the dragged group's own child", () => {
  // same board as quint/tools/replay-group-handler.cjs
  const board = (extra: Partial<State>) =>
    setBoard(
      ["outer", "other", "unselected"],
      [
        gr("outer", 100, 0, ["inner"], "outer"),
        gr("inner", 0, 0, ["child"], "inner"),
        kz("child", 0, 0),
        kz("other", -80, 0),
        kz("unselected", 300, 0),
      ],
      extra
    );
  const inner = () => getGlobal().itemStore[id("inner")] as TGroupItem;

  test("the outer group grabbed directly and released on inner: no cycle", () => {
    board({ drag_target: id("outer") } as Partial<State>);
    onGroupMouseUp(pointer(10, 10) as never, inner());
    expectWellFormed(getGlobal());
  });

  test("a selection of only the outer group released on inner: no cycle", () => {
    board({ drag_target: "selection", selected_items: [id("outer")], is_selected: true } as Partial<State>);
    onGroupMouseUp(pointer(10, 10) as never, inner());
    expectWellFormed(getGlobal());
  });

  test("a selection of the outer group and another kozane released on inner: no cycle", () => {
    board({
      drag_target: "selection",
      selected_items: [id("outer"), id("other")],
      is_selected: true,
    } as Partial<State>);
    onGroupMouseUp(pointer(10, 10) as never, inner());
    expectWellFormed(getGlobal());
  });
});
