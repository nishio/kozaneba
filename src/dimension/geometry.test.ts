import { getGlobal, setGlobal } from "reactn";
import { State } from "reactn/default";
import { INITIAL_GLOBAL_STATE } from "../Global/initializeGlobalState";
import { TGroupItem } from "../Global/TGroupItem";
import { TItemId } from "../Global/TItemId";
import { TKozaneItem } from "../Global/TKozaneItem";
import {
  L1norm,
  L2norm,
  V2,
  add_v2,
  add_v2s,
  add_v2w,
  clone_v2,
  clone_v2w,
  equal_v2,
  mul_v2,
  mul_v2w,
  normalize,
  rotate,
  sub_v2,
  sub_v2s,
  sub_v2w,
} from "./V2";
import { bounding_box_to_rect } from "./bounding_box_to_rect";
import { convert_bounding_box_screen_to_world } from "./convert_bounding_box_screen_to_world";
import { create_squared_position } from "./create_squared_position";
import { get_center_of_screen } from "./get_center_of_screen";
import { get_global_position } from "./get_global_position";
import { get_gravity_point } from "./get_gravity_point";
import { isOverlap } from "./isOverlap";
import { normalize_rect } from "./normalize_rect";
import { selection_range_to_bounding_box } from "./selection_range_to_bounding_box";
import { to_rounded_px } from "./to_rounded_px";
import { TScreenCoord, TWorldCoord } from "./world_to_screen";

const id = (value: string) => value as TItemId;
const world = (x: number, y: number) => [x, y] as TWorldCoord;
const screen = (x: number, y: number) => [x, y] as TScreenCoord;

const kozane = (value: string, position: TWorldCoord): TKozaneItem => ({
  type: "kozane",
  id: id(value),
  text: value,
  position,
  scale: 1,
});

const group = (
  value: string,
  position: TWorldCoord,
  items: string[],
  isOpen = true
): TGroupItem => ({
  type: "group",
  id: id(value),
  text: value,
  position,
  items: items.map(id),
  scale: 1,
  isOpen,
});

const resetGlobal = (partial: Partial<State>) => {
  setGlobal({
    ...INITIAL_GLOBAL_STATE,
    drawOrder: [],
    itemStore: {},
    ...partial,
  } as State);
};

describe("V2 vector math", () => {
  test("addition, subtraction, and scalar multiplication work across coordinate wrappers", () => {
    expect(add_v2([1, 2], [3, -4])).toEqual([4, -2]);
    expect(add_v2w(world(10, 20), world(-3, 5))).toEqual([7, 25]);
    expect(add_v2s(screen(1, 2), screen(4, 6))).toEqual([5, 8]);

    expect(sub_v2([5, 3], [2, 8])).toEqual([3, -5]);
    expect(sub_v2w(world(5, 3), world(2, 8))).toEqual([3, -5]);
    expect(sub_v2s(screen(5, 3), screen(2, 8))).toEqual([3, -5]);

    expect(mul_v2(2.5, [4, -2])).toEqual([10, -5]);
    expect(mul_v2w(-3, world(2, -1))).toEqual([-6, 3]);
  });

  test("clone_v2 and clone_v2w return independent copies", () => {
    const orig: V2 = [3, 7];
    const cloned = clone_v2(orig);
    cloned[0] = 99;
    expect(orig).toEqual([3, 7]);

    const origW = world(11, 13);
    const clonedW = clone_v2w(origW);
    clonedW[1] = -1;
    expect(origW).toEqual([11, 13]);
  });

  test("norms, normalize, equal_v2, and rotate", () => {
    expect(L1norm([3, 4])).toBe(7);
    expect(L2norm([3, 4])).toBe(5);
    const unit = normalize([3, 4]);
    expect(unit[0]).toBeCloseTo(0.6);
    expect(unit[1]).toBeCloseTo(0.8);

    expect(equal_v2([1, 2], [1, 2])).toBe(true);
    expect(equal_v2([1, 2], [1, 3])).toBe(false);

    const rot90 = rotate([1, 0], 90);
    expect(rot90[0]).toBeCloseTo(0);
    expect(rot90[1]).toBeCloseTo(1);

    const rot180 = rotate([2, -3], 180);
    expect(rot180[0]).toBeCloseTo(-2);
    expect(rot180[1]).toBeCloseTo(3);

    const rotMinus90 = rotate([0, 5], -90);
    expect(rotMinus90[0]).toBeCloseTo(5);
    expect(rotMinus90[1]).toBeCloseTo(0);
  });
});

describe("rect and bounding box helpers", () => {
  test("isOverlap detects overlapping, separated, and edge-touching boxes", () => {
    const a = { left: 0, top: 0, right: 10, bottom: 10 };
    expect(isOverlap(a, { left: 5, top: 5, right: 15, bottom: 15 })).toBe(true);
    expect(isOverlap(a, { left: 2, top: 2, right: 8, bottom: 8 })).toBe(true);
    // Edge-touching only: strict inequalities return false
    expect(isOverlap(a, { left: 10, top: 0, right: 20, bottom: 10 })).toBe(
      false
    );
    expect(isOverlap(a, { left: 0, top: 10, right: 10, bottom: 20 })).toBe(
      false
    );
    // Disjoint
    expect(isOverlap(a, { left: 20, top: 20, right: 30, bottom: 30 })).toBe(
      false
    );
  });

  test("normalize_rect handles positive and negative widths/heights", () => {
    expect(
      normalize_rect({ left: 10, top: 20, width: 30, height: 40 })
    ).toEqual({ left: 10, top: 20, width: 30, height: 40 });

    expect(
      normalize_rect({ left: 50, top: 80, width: -20, height: -30 })
    ).toEqual({ left: 30, top: 50, width: 20, height: 30 });
  });

  test("selection_range_to_bounding_box and bounding_box_to_rect invert cleanly", () => {
    const bb = selection_range_to_bounding_box({
      left: 100,
      top: 200,
      width: -40,
      height: -50,
    });
    expect(bb).toEqual({ left: 60, top: 150, right: 100, bottom: 200 });
    expect(bounding_box_to_rect(bb)).toEqual({
      left: 60,
      top: 150,
      width: 40,
      height: 50,
    });
  });

  test("convert_bounding_box_screen_to_world transforms screen bounds via viewport", () => {
    Object.defineProperty(document.body, "clientWidth", {
      value: 800,
      configurable: true,
    });
    Object.defineProperty(document.body, "clientHeight", {
      value: 600,
      configurable: true,
    });
    resetGlobal({ scale: 2, trans_x: 10, trans_y: -20 });

    // screen_to_world([x, y]) = [(x - 400)/2 - 10, (y - 300)/2 + 20]
    expect(
      convert_bounding_box_screen_to_world({
        left: 400,
        top: 300,
        right: 600,
        bottom: 500,
      })
    ).toEqual({
      left: -10,
      top: 20,
      right: 90,
      bottom: 120,
    });
  });
});

describe("layout and position helpers", () => {
  test("get_gravity_point returns the centroid of vectors", () => {
    expect(
      get_gravity_point([
        [0, 0],
        [10, 20],
        [20, 40],
      ])
    ).toEqual([10, 20]);
  });

  test("get_center_of_screen negates trans_x and trans_y", () => {
    resetGlobal({ trans_x: 45, trans_y: -120 });
    expect(get_center_of_screen()).toEqual([-45, 120]);
  });

  test("get_global_position sums open parent chain and collapses on closed groups", () => {
    resetGlobal({
      drawOrder: [id("A")],
      itemStore: {
        A: group("A", world(100, 50), ["B"], true),
        B: group("B", world(30, 20), ["C"], true),
        C: kozane("C", world(5, 6)),
      },
    });
    expect(get_global_position(id("C"), getGlobal())).toEqual([135, 76]);

    // When B is closed, C's position collapses to B's position + A's position
    resetGlobal({
      drawOrder: [id("A")],
      itemStore: {
        A: group("A", world(100, 50), ["B"], true),
        B: group("B", world(30, 20), ["C"], false),
        C: kozane("C", world(5, 6)),
      },
    });
    expect(get_global_position(id("C"), getGlobal())).toEqual([130, 70]);
  });

  test("get_global_position throws on NaN coordinates", () => {
    resetGlobal({
      drawOrder: [id("K")],
      itemStore: {
        K: kozane("K", world(Number.NaN, 0)),
      },
    });
    expect(() => get_global_position(id("K"), getGlobal())).toThrow(
      /invalid V2 found/
    );
  });

  test("create_squared_position places items on a centered grid", () => {
    expect(create_squared_position([])).toEqual([]);
    expect(create_squared_position(["a"], 100, 80, 0)).toEqual([[0, 0]]);
    expect(create_squared_position(["a", "b", "c", "d"], 100, 80, 0)).toEqual([
      [-50, -40],
      [50, -40],
      [-50, 40],
      [50, 40],
    ]);
  });

  test("to_rounded_px formats numbers to 2 decimal px strings", () => {
    expect(to_rounded_px(0)).toBe("0.00px");
    expect(to_rounded_px(12.345)).toBe("12.35px");
    expect(to_rounded_px(-7.1)).toBe("-7.10px");
  });
});
