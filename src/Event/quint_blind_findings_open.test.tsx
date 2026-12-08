import { fireEvent, render, screen } from "@testing-library/react";
import { getGlobal, setGlobal } from "reactn";
import { State } from "reactn/default";
import { vi } from "vitest";
import { INITIAL_GLOBAL_STATE } from "../Global/initializeGlobalState";
import { TItem } from "../Global/TItem";
import { TItemId } from "../Global/TItemId";
import { TGroupItem } from "../Global/TGroupItem";
import { TWorldCoord } from "../dimension/world_to_screen";

// Procedures that still misbehave on the current main (2026-11-30).
//
// 1. From the blind Quint model (procedure 4 of its report): while another
//    kozane is range-selected, press a kozane N that sits in a nested group
//    and drag it to empty canvas. onGenericMouseDown on N clears the
//    selection and returns *without* stopPropagation, meaning "do not start a
//    drag". The same pointerdown bubbles to N's group, whose handler now sees
//    is_selected === false (ReactN's setGlobal is synchronous) and makes that
//    group the drag target. Releasing moves the whole inner group, N's
//    sibling B included, out to the canvas. The blind writer reported this
//    only under the assumption that the cleared selection is visible to the
//    parent handler during the same event; here the real components are
//    rendered and the real event is dispatched through React.
//
// 2. From the Quint model with the property "no new empty untitled group"
//    added during the comparison (not in the blind report, and outside the
//    Lean model, which has no title edit): a titled group whose items are all
//    gone is kept on purpose, and erasing its title then leaves an empty
//    untitled group, the state #137 removes everywhere else.

vi.mock("../API/redraw", () => ({ redraw: vi.fn() }));
vi.mock("../initSentry", () => ({ Sentry: { captureMessage: vi.fn() } }));
vi.mock("firebaseui", () => ({ auth: { AuthUI: vi.fn() } }));
vi.mock("../Cloud/init_firebase", () => ({
  db: {},
  auth: { onAuthStateChanged: vi.fn(), currentUser: null },
}));
vi.mock("../App/hotKey", () => ({ finishButtons: {} }));

import { ItemCanvas } from "../Canvas/ItemCanvas";
import { EditGroupTitleDialog } from "../Dialog/AddKozaneDialog/EditGroupTitleDialog";
import { delete_item_from_world } from "../utils/delete_item_from_world";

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

const parentOf = (s: State, x: string): string | null => {
  for (const [k, v] of Object.entries(s.itemStore)) {
    if (v?.type === "group" && v.items.includes(x as TItemId)) return k;
  }
  return null;
};
const absolute = (s: State, x: string): [number, number] => {
  let ax = 0;
  let ay = 0;
  for (let c: string | null = x; c !== null; c = parentOf(s, c)) {
    const p = s.itemStore[c as TItemId]!.position;
    ax += p[0];
    ay += p[1];
  }
  return [ax, ay];
};

describe("pressing an unselected nested kozane while something else is selected", () => {
  // same board as quint/tools/replay-selection-press.cjs:
  // R (-400,0) at the root and selected; outer (100,0, titled) > inner (50,0) > [N (-10,0), B (10,0)]
  const board = () => {
    setGlobal({
      ...INITIAL_GLOBAL_STATE,
      scale: 1,
      trans_x: 0,
      trans_y: 0,
      drawOrder: [id("R"), id("outer")],
      itemStore: Object.fromEntries(
        [
          kz("R", -400, 0),
          kz("N", -10, 0),
          kz("B", 10, 0),
          gr("inner", 50, 0, ["N", "B"]),
          gr("outer", 100, 0, ["inner"], "outside"),
        ].map((x) => [x.id, x])
      ),
      selected_items: [id("R")],
      is_selected: true,
      selectionRange: { left: 90, top: 380, width: 20, height: 40 },
      mouseState: "",
      drag_target: "",
    } as unknown as State);
    document.elementFromPoint = () => null;
    // the font-size measuring element that the app's index.html provides
    if (document.getElementById("hidden-kozane") === null) {
      const hidden = document.createElement("div");
      hidden.id = "hidden-kozane";
      hidden.appendChild(document.createElement("div"));
      document.body.appendChild(hidden);
    }
  };

  test("the press only clears the selection and starts no drag (onGenericMouseDown:35-39)", () => {
    board();
    render(<ItemCanvas />);
    fireEvent.pointerDown(screen.getByTestId("N"), {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 640,
      clientY: 400,
    });
    const g = getGlobal();
    expect(g.is_selected).toBe(false);
    // the comment in onGenericMouseDown says: "we should not start dragging"
    expect(g.drag_target).toBe("");
  });

  test("dragging to empty canvas does not move the pressed kozane's sibling", () => {
    board();
    render(<ItemCanvas />);
    const beforeB = absolute(getGlobal(), "B");
    expect(beforeB).toEqual([160, 0]);
    fireEvent.pointerDown(screen.getByTestId("N"), {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 640,
      clientY: 400,
    });
    const canvas = screen.getByTestId("ba");
    fireEvent.pointerMove(canvas, { pointerId: 1, pointerType: "mouse", clientX: 660, clientY: 550 });
    fireEvent.pointerMove(canvas, { pointerId: 1, pointerType: "mouse", clientX: 680, clientY: 700 });
    fireEvent.pointerUp(canvas, { pointerId: 1, pointerType: "mouse", button: 0, clientX: 680, clientY: 700 });
    const s = getGlobal();
    expect.soft(absolute(s, "B")).toEqual(beforeB);
    expect.soft(parentOf(s, "inner")).toBe("outer");
    expect.soft(s.drawOrder).toEqual(["R", "outer"]);
  });
});

describe("erasing the title of an emptied titled group", () => {
  test("leaves no empty untitled group (the state #137 cleans up)", () => {
    setGlobal({
      ...INITIAL_GLOBAL_STATE,
      drawOrder: [id("T"), id("other")],
      itemStore: Object.fromEntries(
        [gr("T", 0, 0, ["k"], "title"), kz("k", 0, 0), kz("other", 300, 0)].map((x) => [x.id, x])
      ),
    } as unknown as State);
    // delete the last kozane: a titled group is kept on purpose
    delete_item_from_world(id("k"));
    expect((getGlobal().itemStore[id("T")] as TGroupItem).items).toEqual([]);
    // Group menu > Edit title > empty > Save Change
    setGlobal({ dialog: "EditGroupTitle", clicked_target: id("T") } as unknown as State);
    render(<EditGroupTitleDialog />);
    fireEvent.change(screen.getByTestId("textarea"), { target: { value: "" } });
    fireEvent.click(screen.getByTestId("edit-group-title-button"));
    const s = getGlobal();
    const emptyUntitled = Object.values(s.itemStore).filter(
      (x) => x.type === "group" && x.items.length === 0 && x.text === ""
    );
    expect(emptyUntitled.map((x) => x.id)).toEqual([]);
  });
});
