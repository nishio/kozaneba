// Guard for e3893d3: a saved ba doc is not checked against RTLineAnnot when
// it is loaded, so a line can hold values of the wrong type (written by an
// older client or by anyone who can edit a shared ba). The line and its
// dialog read them through src/utils/annotation_values.ts. The helpers have
// their own unit test; this one checks that the components still use them.
// (The Cypress spec test_line_label.cy.ts checks the same in a browser.)
import { render, screen } from "@testing-library/react";
import { setGlobal } from "reactn";
import { vi } from "vitest";
import { INITIAL_GLOBAL_STATE } from "../../Global/initializeGlobalState";
import { TAnnotation } from "../../Global/TAnnotation";
import { TItemId } from "../../Global/TItemId";
import { TWorldCoord } from "../../dimension/world_to_screen";
import { ref_of_annotation } from "../../utils/annotation_ref";
import { EditAnnotationDialog } from "../../Dialog/EditAnnotationDialog";
import { AnnotationLayer } from "./AnnotationLayer";

vi.mock("firebaseui", () => ({ auth: { AuthUI: vi.fn() } }));
vi.mock("../../Cloud/init_firebase", () => ({
  db: {},
  auth: { onAuthStateChanged: vi.fn(), currentUser: null },
}));

const id = (value: string) => value as TItemId;
const kozane = (value: string, x: number, y: number) => ({
  type: "kozane" as const,
  id: id(value),
  text: value,
  position: [x, y] as TWorldCoord,
  scale: 1,
});

// a line A-B with some fields replaced by values of the wrong type
const bad_line = (fields: Record<string, unknown>) =>
  ({
    type: "line",
    items: [id("A"), id("B")],
    heads: ["none", "none"],
    is_doubled: false,
    custom: {},
    ...fields,
  } as unknown as TAnnotation);

const show = (a: TAnnotation) => {
  setGlobal({
    ...INITIAL_GLOBAL_STATE,
    drawOrder: [id("A"), id("B")],
    itemStore: { A: kozane("A", 0, 0), B: kozane("B", 500, 0) },
    annotations: [a],
  });
  return render(<AnnotationLayer />);
};

describe("a line with values of the wrong type", () => {
  test("a numeric label is shown instead of crashing the ba", () => {
    show(bad_line({ label: 123 }));
    expect(screen.getByTestId("annotation-layer").textContent).toContain("123");
  });

  test("a string stroke_width keeps the hit area narrow (3 + 12, not \"3\" + 12)", () => {
    show(bad_line({ custom: { stroke_width: "3" } }));
    expect(screen.getByTestId("line-label-hit-0-0").getAttribute("stroke-width")).toBe("16");
  });

  test.each(["wide", "", null])(
    "a stroke_width that is not a number (%j) draws the default line",
    (value) => {
      const hit_width = (a: TAnnotation) => {
        const { unmount } = show(a);
        const w = screen.getByTestId("line-label-hit-0-0").getAttribute("stroke-width");
        unmount();
        return w;
      };
      const expected = hit_width(bad_line({}));
      expect(expected).toMatch(/^\d+(\.\d+)?$/);
      expect(hit_width(bad_line({ custom: { stroke_width: value } }))).toBe(expected);
    }
  );

  test("a string arrow_head_size draws a normal arrow head", () => {
    show(
      bad_line({ heads: ["none", "arrow"], custom: { arrow_head_size: "20" } })
    );
    const lines = Array.from(
      screen.getByTestId("annotation-layer").querySelectorAll("line")
    ).slice(1);
    expect(lines.length).toBe(2);
    for (const l of lines) {
      const dx = Number(l.getAttribute("x2")) - Number(l.getAttribute("x1"));
      const dy = Number(l.getAttribute("y2")) - Number(l.getAttribute("y1"));
      expect(Math.hypot(dx, dy)).toBeLessThan(40);
    }
  });

  test("the dialog opens for a line whose opacity is a string", () => {
    const annotations = [bad_line({ custom: { opacity: "0.5" } })];
    setGlobal({
      ...INITIAL_GLOBAL_STATE,
      annotations,
      dialog: "EditAnnotation",
      clicked_annotation: ref_of_annotation(annotations, 0),
    });
    render(<EditAnnotationDialog />);
    expect(screen.getByText("Opacity: 0.50")).toBeTruthy();
  });
});
