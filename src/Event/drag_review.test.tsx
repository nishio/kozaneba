import { fireEvent, render, screen } from "@testing-library/react";
import { getGlobal, setGlobal } from "reactn";
import { vi } from "vitest";
import { ItemCanvas } from "../Canvas/ItemCanvas";
import { INITIAL_GLOBAL_STATE } from "../Global/initializeGlobalState";
import { TItemId } from "../Global/TItemId";
import { AdjustFontSize } from "../Kozane/AdjustFontSize";
import { TWorldCoord, world_to_screen } from "../dimension/world_to_screen";
import { MenuAnchor } from "../utils/show_menu";

vi.mock("../initSentry", () => ({ Sentry: { captureMessage: vi.fn() } }));
vi.mock("firebaseui", () => ({ auth: { AuthUI: vi.fn() } }));
vi.mock("../Cloud/init_firebase", () => ({
  db: {},
  auth: { onAuthStateChanged: vi.fn(), currentUser: null },
}));
vi.mock("../App/hotKey", () => ({ finishButtons: {} }));

const id = (s: string) => s as TItemId;
const world = (x: number, y: number) => [x, y] as TWorldCoord;
const touch = (x: number, y: number) => {
  const [clientX, clientY] = world_to_screen(world(x, y));
  return { pointerId: 1, pointerType: "touch", isPrimary: true, button: 0, clientX, clientY };
};

test("a slightly unsteady tap on a nested kozane dismisses the previous range selection", () => {
  setGlobal({
    ...INITIAL_GLOBAL_STATE,
    drawOrder: [id("other"), id("group")],
    itemStore: {
      other: { type: "kozane", id: id("other"), text: "Other", position: world(200, 200), scale: 1 },
      group: {
        type: "group", id: id("group"), text: "Group", position: world(600, 300),
        scale: 1, isOpen: true, items: [id("child")],
      },
      child: { type: "kozane", id: id("child"), text: "Child", position: world(0, 0), scale: 1 },
    },
  });
  render(<><AdjustFontSize /><MenuAnchor /><ItemCanvas /></>);
  const canvas = screen.getByTestId("ba");

  fireEvent.pointerDown(canvas, touch(100, 100));
  fireEvent.pointerMove(canvas, touch(300, 300));
  fireEvent.pointerUp(canvas, touch(300, 300));
  expect(getGlobal().selected_items).toEqual(["other"]);

  // A touch that moves by (2, 1) is a tap on an item (pinch_blockers.test,
  // §8). The finger is still well inside this kozane when it lifts.
  fireEvent.pointerDown(screen.getByTestId("child"), touch(600, 300));
  document.elementFromPoint = () => screen.getByTestId("child");
  fireEvent.pointerMove(canvas, touch(602, 301));
  fireEvent.pointerUp(canvas, touch(602, 301));

  expect(getGlobal()).toMatchObject({ selected_items: [], is_selected: false, menu: "" });
});
