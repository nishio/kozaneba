import { act, fireEvent, render, screen } from "@testing-library/react";
import { getGlobal, setGlobal } from "reactn";
import { State } from "reactn/default";
import { vi } from "vitest";
import { add_arrow } from "../API/add_arrow";
import { AnnotationLayer } from "../Canvas/Annotation/AnnotationLayer";
import { handle_making_line } from "../Event/handle_making_line";
import { INITIAL_GLOBAL_STATE } from "../Global/initializeGlobalState";
import { TAnnotation } from "../Global/TAnnotation";
import { TItemId } from "../Global/TItemId";
import { TWorldCoord } from "../dimension/world_to_screen";
import { update_annotation_after_deletion } from "../utils/update_annotation_after_deletion";
import { EditAnnotationDialog } from "./EditAnnotationDialog";

// These tests FAIL on the current code (after #143). Each states what the
// blind Quint model required of the dialog, and the current code does not do it.
// - 5: known to the Lean check too (no_resolver_without_id): with no id on a
//   line, no rule can tell this apart from "nothing happened".
// - 6 and 7: the dialog closes although the opened line is still there. The Lean
//   check counts this as acceptable ("closing only means opening it again");
//   the blind Quint model counted it as a failure (6: its extra condition,
//   7: its required condition 4).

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
const peer = (annotations: TAnnotation[], ...ops: (() => void)[]) => {
  setGlobal({ ...INITIAL_GLOBAL_STATE, annotations: copy(annotations) });
  ops.forEach((op) => op());
  return copy(getGlobal().annotations);
};
const peer_dialog_delete = (index: number) => () =>
  setGlobal({
    annotations: getGlobal().annotations.filter((_, i) => i !== index),
  });
const peer_delete_between = (start: string, end: string) => () => {
  setGlobal({ line_start: id(start), line_type: "delete" });
  handle_making_line(id(end));
};
const peer_add_line = (items: string[], label: string) => () =>
  add_arrow(items.map(id), items.map(() => "none"), false, undefined, label);
const peer_delete_kozane = (item: string) => () => {
  const g = { annotations: copy(getGlobal().annotations) } as unknown as State;
  update_annotation_after_deletion(g, id(item));
  setGlobal({ annotations: g.annotations });
};

// Open the dialog the way the app does: right click on the line, so the
// reference is made by the code under test (before or after #143).
const kozane = (value: string, x: number, y: number) => ({
  type: "kozane" as const,
  id: id(value),
  text: value,
  position: [x, y] as TWorldCoord,
  scale: 1,
});
const show = (annotations: TAnnotation[]) => {
  setGlobal({
    ...INITIAL_GLOBAL_STATE,
    drawOrder: [id("A"), id("B"), id("C")],
    itemStore: {
      A: kozane("A", 0, 0),
      B: kozane("B", 500, 0),
      C: kozane("C", 500, 500),
    },
    annotations,
  });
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
const dialog_label = () =>
  (screen.queryByLabelText("Label") as HTMLInputElement | null)?.value ?? null;

describe("procedures reported by the blind Quint model that the current code still fails", () => {
  test("5. A-B is open, one save of the other client deletes it and draws A-B again: the dialog closes, it does not edit the new line", () => {
    const before = [line(["A", "B"], "old")];
    const saved = peer(
      before,
      peer_delete_between("A", "B"),
      peer_add_line(["A", "B"], "new")
    );
    expect(saved.map((a) => a.label)).toEqual(["new"]);

    open_dialog(before, 0);
    receive(saved);
    expect(dialog_label()).toBeNull();
  });

  test("6. A-B-C is open, the other client deletes kozane C: the dialog keeps editing the line, now A-B", () => {
    const before = [line(["A", "B", "C"], "abc")];
    const saved = peer(before, peer_delete_kozane("C"));
    expect(saved.map((a) => a.items)).toEqual([["A", "B"]]);

    open_dialog(before, 0);
    receive(saved);
    expect(dialog_label()).toBe("abc");
  });

  test("7. the first of two A-B lines is open, the other client deletes the second: the dialog keeps editing the first", () => {
    const before = [line(["A", "B"], "first"), line(["A", "B"], "second")];
    const saved = peer(before, peer_dialog_delete(1));
    expect(saved.map((a) => a.label)).toEqual(["first"]);

    open_dialog(before, 0);
    receive(saved);
    expect(dialog_label()).toBe("first");
  });
});
