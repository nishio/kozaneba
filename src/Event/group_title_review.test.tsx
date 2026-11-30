import { fireEvent, render, screen } from "@testing-library/react";
import { getGlobal, setGlobal } from "reactn";
import { vi } from "vitest";
import { add_arrow } from "../API/add_arrow";
import { AnnotationLayer } from "../Canvas/Annotation/AnnotationLayer";
import { EditGroupTitleDialog } from "../Dialog/AddKozaneDialog/EditGroupTitleDialog";
import { INITIAL_GLOBAL_STATE } from "../Global/initializeGlobalState";
import { TGroupItem } from "../Global/TGroupItem";
import { TItem } from "../Global/TItem";
import { TItemId } from "../Global/TItemId";
import { get_global_position } from "../dimension/get_global_position";
import { get_group_bounding_box } from "../dimension/get_group_bounding_box";
import { TWorldCoord } from "../dimension/world_to_screen";

vi.mock("firebaseui", () => ({ auth: { AuthUI: vi.fn() } }));
vi.mock("../Cloud/init_firebase", () => ({
  auth: { onAuthStateChanged: vi.fn(), currentUser: null },
  db: {},
}));
vi.mock("../App/hotKey", () => ({ finishButtons: {} }));

const id = (value: string) => value as TItemId;
const kozane = (name: string, x: number): TItem => ({
  type: "kozane",
  id: id(name),
  text: name,
  position: [x, 0] as TWorldCoord,
  scale: 1,
});
const group = (name: string, x: number, text: string, children: string[] = []): TGroupItem => ({
  type: "group",
  id: id(name),
  text,
  position: [x, 0] as TWorldCoord,
  scale: 1,
  isOpen: true,
  items: children.map(id),
});
const board = (roots: string[], items: TItem[]) => {
  setGlobal({
    ...INITIAL_GLOBAL_STATE,
    drawOrder: roots.map(id),
    itemStore: Object.fromEntries(items.map((it) => [it.id, it])),
    clicked_target: id("G"),
    dialog: "EditGroupTitle",
  });
};
const eraseTitle = () => {
  fireEvent.change(screen.getByTestId("textarea"), { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: "Save Change" }));
};

test("after erasing a nested group's title, the line to the parent still touches its frame", () => {
  board(["parent", "outside"], [
    group("parent", 0, "parent", ["G", "remaining"]),
    group("G", -300, "title"),
    kozane("remaining", 300),
    kozane("outside", -1000),
  ]);
  add_arrow([id("parent"), id("outside")], ["none", "none"]);
  render(
    <>
      <AnnotationLayer />
      <EditGroupTitleDialog />
    </>
  );
  const frameLeft = () =>
    get_group_bounding_box(getGlobal().itemStore.parent as TGroupItem).left;
  const lineStart = () => {
    const line = screen.getByTestId("annotation-layer").querySelector("line")!;
    return Number(line.getAttribute("x1"));
  };
  expect(lineStart()).toBe(frameLeft());
  const remainingPosition = get_global_position(id("remaining"), getGlobal());
  eraseTitle();
  expect(getGlobal().itemStore.G).toBeUndefined();
  expect(get_global_position(id("remaining"), getGlobal())).toEqual(remainingPosition);
  expect(lineStart()).toBe(frameLeft());
});

test("a board with a repeated group endpoint still renders after erasing its title", () => {
  board(["G", "B", "C"], [group("G", 0, "title"), kozane("B", 300), kozane("C", 800)]);
  // The public API accepts a repeated endpoint. B and C still share a line if G goes away.
  add_arrow(
    [id("G"), id("B"), id("G"), id("C")],
    ["none", "arrow", "none", "arrow"],
    false,
    undefined,
    "relation"
  );
  const layer = render(<AnnotationLayer />);
  expect(screen.getByText("relation")).toBeInTheDocument();
  layer.unmount();
  render(<EditGroupTitleDialog />);
  eraseTitle();
  const state = getGlobal();
  const relation = state.annotations.find((line) => line.label === "relation");
  expect(relation?.items).toEqual(expect.arrayContaining([id("B"), id("C")]));
  expect(relation!.items.filter((endpoint) => !state.itemStore[endpoint])).toEqual([]);
  render(<AnnotationLayer />);
  expect(screen.getByText("relation")).toBeInTheDocument();
});
