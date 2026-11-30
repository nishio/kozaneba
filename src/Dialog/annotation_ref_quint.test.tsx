import { act, fireEvent, render, screen } from "@testing-library/react";
import { getGlobal, setGlobal } from "reactn";
import { vi } from "vitest";
import { add_arrow } from "../API/add_arrow";
import { AnnotationLayer } from "../Canvas/Annotation/AnnotationLayer";
import { handle_making_line } from "../Event/handle_making_line";
import { INITIAL_GLOBAL_STATE } from "../Global/initializeGlobalState";
import { TAnnotation } from "../Global/TAnnotation";
import { TItemId } from "../Global/TItemId";
import { TWorldCoord } from "../dimension/world_to_screen";
import { delete_item_from_world } from "../utils/delete_item_from_world";
import { EditAnnotationDialog } from "./EditAnnotationDialog";

// The procedures that a blind Quint model of the code before #143 reported
// (written without knowing the Lean results), run against the current code.
// Every case here took another line before #143; the current code does not.
// Cases the current code still fails are in annotation_ref_quint_open.test.tsx.

// LineAnnot and handle_making_line import the API, which would initialize Firebase Auth
vi.mock("firebaseui", () => ({ auth: { AuthUI: vi.fn() } }));
vi.mock("../Cloud/init_firebase", () => ({
  db: {},
  auth: { onAuthStateChanged: vi.fn(), currentUser: null },
}));

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

const id = (value: string) => value as TItemId;
const line = (items: string[], label: string): TAnnotation => ({
  type: "line",
  items: items.map(id),
  heads: items.map(() => "none"),
  is_doubled: false,
  label,
  custom: {},
});
const copy = (annotations: TAnnotation[]): TAnnotation[] =>
  JSON.parse(JSON.stringify(annotations));

// What the other client saves: run its own code on a copy of the array.
const peer = (annotations: TAnnotation[], ...ops: (() => void)[]) => {
  setGlobal({ ...INITIAL_GLOBAL_STATE, annotations: copy(annotations) });
  ops.forEach((op) => op());
  return copy(getGlobal().annotations);
};
// the other client's dialog: annotations.filter((_, i) => i !== index)
const peer_dialog_delete = (index: number) => () =>
  setGlobal({
    annotations: getGlobal().annotations.filter((_, i) => i !== index),
  });
// the other client's "delete" line mode between two kozane
const peer_delete_between = (start: string, end: string) => () => {
  setGlobal({ line_start: id(start), line_type: "delete" });
  handle_making_line(id(end));
};
const peer_add_line = (items: string[], label: string) => () =>
  add_arrow(items.map(id), items.map(() => "none"), false, undefined, label);

// Open the dialog the way the app does: right click on the line, so the
// reference is made by the code under test (before or after #143).
const kozane = (value: string, x: number, y: number) => ({
  type: "kozane" as const,
  id: id(value),
  text: value,
  position: [x, y] as TWorldCoord,
  scale: 1,
});
const set_board = (annotations: TAnnotation[]) =>
  setGlobal({
    ...INITIAL_GLOBAL_STATE,
    drawOrder: [id("A"), id("B"), id("C")],
    itemStore: {
      A: kozane("A", 0, 0),
      B: kozane("B", 500, 0),
      C: kozane("C", 500, 500),
    },
    annotations: copy(annotations),
  });
const show = (annotations: TAnnotation[]) => {
  set_board(annotations);
  render(
    <>
      <AnnotationLayer />
      <EditAnnotationDialog />
    </>
  );
};
const open_dialog = (annotations: TAnnotation[], index: number) => {
  show(annotations);
  fireEvent.contextMenu(screen.getByTestId(`line-label-hit-${index}-0`));
};
const receive = (annotations: TAnnotation[]) =>
  act(() => {
    setGlobal({ annotations });
  });
const labels = () => getGlobal().annotations.map((a) => a.label);
const dialog_label = () =>
  (screen.queryByLabelText("Label") as HTMLInputElement | null)?.value ?? null;

describe("procedures reported by the blind Quint model, on the current code", () => {
  test("1. the second of two A-B lines is open and the other client deletes it: the dialog closes (before #143 it moved to the first, and Delete removed it too)", () => {
    const before = [line(["A", "B"], "first"), line(["A", "B"], "second")];
    const saved = peer(before, peer_dialog_delete(1));
    expect(saved.map((a) => a.label)).toEqual(["first"]);

    open_dialog(before, 1);
    expect(dialog_label()).toBe("second");
    receive(saved);
    expect(dialog_label()).toBeNull();
    expect(getGlobal().clicked_annotation).toBeNull();
    expect(labels()).toEqual(["first"]);
  });

  test("2. inline editor on the upper of two A-B lines, the other client deletes B-C in the line delete mode: Enter writes into the same line", () => {
    const before = [
      line(["B", "C"], "bc"),
      line(["A", "B"], "first"),
      line(["A", "B"], "second"),
    ];
    const saved = peer(before, peer_delete_between("C", "B"));
    expect(saved.map((a) => a.label)).toEqual(["first", "second"]);

    show(before);
    fireEvent.doubleClick(screen.getByTestId("line-label-hit-2-0"));
    expect(screen.getByDisplayValue("second")).toBeInTheDocument();

    receive(saved);
    fireEvent.change(screen.getByDisplayValue("second"), {
      target: { value: "edited" },
    });
    fireEvent.keyDown(screen.getByDisplayValue("edited"), { key: "Enter" });
    expect(labels()).toEqual(["first", "edited"]);
  });

  test("3a. [B-C, A-B] with A-B open, one save adds another A-B and deletes B-C: the dialog closes instead of moving to the new A-B", () => {
    const before = [line(["B", "C"], "bc"), line(["A", "B"], "first")];
    const saved = peer(
      before,
      peer_add_line(["A", "B"], "second"),
      peer_delete_between("B", "C")
    );
    expect(saved.map((a) => a.label)).toEqual(["first", "second"]);

    open_dialog(before, 1);
    expect(dialog_label()).toBe("first");
    receive(saved);
    expect(dialog_label()).toBeNull();
    expect(getGlobal().clicked_annotation).toBeNull();
    expect(labels()).toEqual(["first", "second"]);
  });

  test("3b. the same two changes in two saves: the dialog closes at the first one", () => {
    const before = [line(["B", "C"], "bc"), line(["A", "B"], "first")];
    const added = peer(before, peer_add_line(["A", "B"], "second"));
    const saved = peer(added, peer_delete_between("B", "C"));

    open_dialog(before, 1);
    expect(dialog_label()).toBe("first");
    receive(added);
    expect(labels()).toEqual(["bc", "first", "second"]);
    expect(dialog_label()).toBeNull();
    expect(getGlobal().clicked_annotation).toBeNull();
    receive(saved);
    expect(labels()).toEqual(["first", "second"]);
    expect(dialog_label()).toBeNull();
    expect(getGlobal().clicked_annotation).toBeNull();
  });

  test("3c. [B-C, A-B, A-B] with the lower A-B open, the other client deletes B-C: the dialog keeps the lower one", () => {
    const before = [
      line(["B", "C"], "bc"),
      line(["A", "B"], "first"),
      line(["A", "B"], "second"),
    ];
    const saved = peer(before, peer_delete_between("B", "C"));

    open_dialog(before, 1);
    receive(saved);
    expect(dialog_label()).toBe("first");
    fireEvent.change(screen.getByLabelText("Label"), {
      target: { value: "edited" },
    });
    expect(labels()).toEqual(["edited", "second"]);
  });

  test("4. [A-C, A-B, A-B-C] with A-B open, the other client deletes kozane C: the dialog closes instead of taking the shortened A-B-C", () => {
    const before = [
      line(["A", "C"], "ac"),
      line(["A", "B"], "ab"),
      line(["A", "B", "C"], "abc"),
    ];
    set_board(before);
    delete_item_from_world(id("C"));
    const { itemStore, drawOrder, annotations } = getGlobal();
    expect(itemStore.C).toBeUndefined();
    expect(drawOrder).toEqual(["A", "B"]);
    expect(annotations.map((a) => a.label)).toEqual(["ab", "abc"]);
    expect(annotations.map((a) => a.items)).toEqual([
      ["A", "B"],
      ["A", "B"],
    ]);

    open_dialog(before, 1);
    expect(dialog_label()).toBe("ab");
    act(() => {
      setGlobal({ itemStore, drawOrder, annotations });
    });
    expect(getGlobal().itemStore.C).toBeUndefined();
    expect(getGlobal().drawOrder).toEqual(["A", "B"]);
    expect(dialog_label()).toBeNull();
    expect(getGlobal().clicked_annotation).toBeNull();
    expect(labels()).toEqual(["ab", "abc"]);
  });
});
