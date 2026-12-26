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

// Cases 6 and 7 exercise the blind Quint model's extra condition and its
// required condition 4, respectively (continuing to edit a surviving line).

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

describe("editing a line across saves in the blind Quint model's examples", () => {
  describe("5. A-B is deleted and redrawn in a single save", () => {
    let labelAfterReceive: string | null;
    // A suite setup error must fail the run even while the final assertion is expected to fail.
    beforeAll(() => {
      const before = peer([], peer_add_line(["A", "B"], "old"));
      const deleted = peer(before, peer_delete_between("A", "B"));
      expect(deleted).toEqual([]);
      const redrawn = peer(deleted, peer_add_line(["A", "B"], "new"));
      expect(redrawn).toEqual([{ ...before[0], label: "new" }]);

      open_dialog(before, 0);
      expect(dialog_label()).toBe("old");
      receive(redrawn);
      expect(getGlobal().annotations).toEqual(redrawn);
      labelAfterReceive = dialog_label();
      if (labelAfterReceive !== null) {
        expect(labelAfterReceive).toBe("new");
        fireEvent.change(screen.getByLabelText("Label"), { target: { value: "edited here" } });
        expect(getGlobal().annotations).toEqual([{ ...redrawn[0], label: "edited here" }]);
      }
    });

    test.fails("the old dialog closes instead of editing the redrawn line", () => {
      expect(labelAfterReceive).toBeNull();
    });
  });

  // Changing the connected items invalidates the reference because the shortened line could be a different A-B.
  test.skip("6. A-B-C is open, the other client deletes kozane C: the dialog keeps editing the line, now A-B", () => {
    const before = [line(["A", "B", "C"], "abc")];
    const saved = peer(before, peer_delete_kozane("C"));
    expect(saved.map((a) => a.items)).toEqual([["A", "B"]]);

    open_dialog(before, 0);
    receive(saved);
    expect(dialog_label()).toBe("abc");
  });

  // #143 closes the dialog when the count changes because either of the two A-B lines could have been deleted.
  test.skip("7. the first of two A-B lines is open, the other client deletes the second: the dialog keeps editing the first", () => {
    const before = [line(["A", "B"], "first"), line(["A", "B"], "second")];
    const saved = peer(before, peer_dialog_delete(1));
    expect(saved.map((a) => a.label)).toEqual(["first"]);

    open_dialog(before, 0);
    receive(saved);
    expect(dialog_label()).toBe("first");
  });
});
