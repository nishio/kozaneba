import { fireEvent, render, screen } from "@testing-library/react";
import { getGlobal, setGlobal } from "reactn";
import { vi } from "vitest";
import { state_to_docdate } from "../Cloud/state_to_docdate";
import { EditGroupTitleDialog } from "../Dialog/AddKozaneDialog/EditGroupTitleDialog";
import { INITIAL_GLOBAL_STATE } from "../Global/initializeGlobalState";
import { TItemId } from "../Global/TItemId";
import { TWorldCoord } from "../dimension/world_to_screen";
import { delete_item_from_world } from "../utils/delete_item_from_world";

vi.mock("../API/redraw", () => ({ redraw: vi.fn() }));
vi.mock("../initSentry", () => ({ Sentry: { captureMessage: vi.fn() } }));
vi.mock("firebaseui", () => ({ auth: { AuthUI: vi.fn() } }));
vi.mock("../Cloud/init_firebase", () => ({
  db: {},
  auth: { onAuthStateChanged: vi.fn(), currentUser: null },
}));
vi.mock("../App/hotKey", () => ({ finishButtons: {} }));

test("saving only a group title preserves the user's label on its connecting line", () => {
  const group = "group" as TItemId;
  const child = "child" as TItemId;
  const other = "other" as TItemId;
  const origin = [0, 0] as TWorldCoord;
  const label = "Interview before publishing";
  setGlobal({
    ...INITIAL_GLOBAL_STATE,
    drawOrder: [group, other],
    itemStore: {
      [group]: { id: group, type: "group", text: "Draft", items: [child], position: origin, scale: 1, isOpen: true },
      [child]: { id: child, type: "kozane", text: "Notes", position: origin, scale: 1 },
      [other]: { id: other, type: "kozane", text: "Publish", position: [300, 0] as TWorldCoord, scale: 1 },
    },
    annotations: [{ type: "line", items: [group, other], heads: ["none", "arrow"], label, is_doubled: false, custom: {} }],
  });
  delete_item_from_world(child);
  expect(state_to_docdate(getGlobal()).annotations).toEqual([
    expect.objectContaining({ label, items: [group, other] }),
  ]);

  setGlobal({ clicked_target: group, dialog: "EditGroupTitle" });
  render(<EditGroupTitleDialog />);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: "Save Change" }));

  // Only the title was edited. The user has not confirmed deleting the line.
  const saved = state_to_docdate(getGlobal());
  expect(saved.itemStore[group]).toMatchObject({ text: "", items: [] });
  expect(saved.annotations).toEqual([
    expect.objectContaining({ label, items: [group, other], heads: ["none", "arrow"] }),
  ]);
});

test("cleanup stops at an untitled ancestor with an unlabelled line", () => {
  const parent = "parent" as TItemId;
  const group = "group" as TItemId;
  const other = "other" as TItemId;
  const origin = [0, 0] as TWorldCoord;
  const line = {
    type: "line" as const, items: [other, parent], heads: ["arrow" as const, "none" as const],
    is_doubled: false, custom: {},
  };
  setGlobal({
    ...INITIAL_GLOBAL_STATE,
    drawOrder: [parent, other],
    itemStore: {
      [parent]: { id: parent, type: "group", text: "", items: [group], position: origin, scale: 1, isOpen: true },
      [group]: { id: group, type: "group", text: "Draft", items: [], position: origin, scale: 1, isOpen: true },
      [other]: { id: other, type: "kozane", text: "Publish", position: [300, 0] as TWorldCoord, scale: 1 },
    },
    annotations: [line],
    clicked_target: group,
    dialog: "EditGroupTitle",
  });
  render(<EditGroupTitleDialog />);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: "Save Change" }));

  const saved = state_to_docdate(getGlobal());
  expect(saved.itemStore[group]).toBeUndefined();
  expect(saved.itemStore[parent]).toMatchObject({ items: [], text: "" });
  expect(saved.annotations).toEqual([line]);
});
