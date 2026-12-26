import type {
  ChangeEvent,
  KeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import { State } from "reactn/default";
import { kozaneba } from "../../API/KozanebaAPI";
import { bounding_box_to_rect } from "../../dimension/bounding_box_to_rect";
import { get_item_bounding_box } from "../../dimension/get_bounding_box";
import { get_global_position } from "../../dimension/get_global_position";
import {
  add_v2,
  equal_v2,
  L2norm,
  mul_v2,
  normalize,
  rotate,
  sub_v2,
  V2,
} from "../../dimension/V2";
import { get_total_offset_of_parents } from "../../Event/get_total_offset_of_parents";
import { TLineAnnot } from "../../Global/TAnnotation";
import { TItemId } from "../../Global/TItemId";
import { updateGlobal } from "../../Global/updateGlobal";
import { find_parent } from "../../utils/find_parent";
import { dev_log } from "../../utils/dev";
import { KOZANE_WIDTH } from "../../utils/kozane_constants";
import { mark_local_changed } from "../../utils/mark_local_changed";
import {
  arrow_head_size_of,
  label_of,
  stroke_width_of,
} from "../../utils/annotation_values";
import {
  ref_of_annotation,
  resolve_annotation_ref,
} from "../../utils/annotation_ref";
import { AnnotationLabel } from "./AnnotationLabel";
import { get_box_line_crosspoint } from "./get_box_line_crosspoint";
import { get_middle_point } from "./get_middle_point";
import { Line } from "./Line";

const arrow_angle = 30; // degrees
const arrow_tan = Math.tan((arrow_angle / 180) * Math.PI);
const arrow_sin = Math.sin((arrow_angle / 180) * Math.PI);

// Touch has no reliable dblclick, so a second tap on the same line-label hit
// target within this window opens the inline editor (mouse keeps onDoubleClick).
const DOUBLE_TAP_MS = 300;
const lineLabelLastTap = new Map<string, number>();

// What LineAnnot draws: `visual` goes above the kozane, `hit` (the transparent
// lines that take double click / right click) goes below them, so a kozane or
// group always gets the press when it overlaps a line.
export type TLineAnnotElements = {
  visual: JSX.Element;
  hit: JSX.Element | null;
};

export const LineAnnot = (
  g: State,
  a: TLineAnnot,
  annot_index: number
): TLineAnnotElements | null => {
  const lines = [] as [V2, V2, number][];
  // currently ignore items[2~], and item deletion
  const positions = a.items.map((id: TItemId) => get_global_position(id, g));
  const center = get_middle_point(positions);

  const is_doubled = a.is_doubled;
  // read through *_of: a saved doc may hold e.g. "3" instead of 3, and
  // "3" + 12 is "312"
  const stroke_width = stroke_width_of(a);
  const current_label = label_of(a);

  const arrow_head_size =
    arrow_head_size_of(a) +
    (is_doubled ? stroke_width / arrow_sin : 0);

  let group_opacity = 1.0;
  const opacity_from_length = (length: number): number => {
    const threshold = KOZANE_WIDTH;
    if (!kozaneba.constants.to_adjust_opacity_of_lines_by_length) {
      return 1;
    }
    if (length < threshold) {
      return 1;
    } else if (length < threshold * 3) {
      // from 1.0 to 0.1
      return 1 + (-0.9 * (length - threshold)) / (2 * threshold);
    }
    return 0.1;
  };

  const draw_arrowhead = (
    h: "none" | "arrow" | undefined,
    head: V2,
    tail: V2,
    index: number
  ): void => {
    if (h === "arrow") {
      if (head === undefined || equal_v2(head, tail)) return;
      // arrow head
      const n = normalize(sub_v2(head, tail));
      const h1 = sub_v2(head, mul_v2(arrow_head_size, rotate(n, arrow_angle)));
      const h2 = sub_v2(head, mul_v2(arrow_head_size, rotate(n, -arrow_angle)));

      lines.push([h1, head, 1]);
      lines.push([h2, head, 1]);
    }
  };

  if (a.items.length === 2) {
    if (equal_v2(positions[0]!, positions[1]!)) {
      // same point. e.g. in the same closed group
      return null;
    }
  }

  const get_rect = (id: TItemId) => {
    const parent = find_parent(id, g);
    if (parent === null) {
      return bounding_box_to_rect(get_item_bounding_box(id));
    }
    const offset = get_total_offset_of_parents(parent, g);
    dev_log({ offset });
    const { top, left, width, height } = bounding_box_to_rect(
      get_item_bounding_box(id)
    );
    const [left2, top2] = add_v2([left, top], offset);
    return { top: top2, left: left2, width, height };
  };
  const rects = a.items.map(get_rect);
  const crosspoints = a.items.map((id: TItemId, index: number) => {
    const p = positions[index]!;
    if (!equal_v2(p, center)) {
      return get_box_line_crosspoint(p, center, rects[index]!);
    } else {
      return undefined;
    }
  });

  if (a.items.length === 2) {
    const cp0 = crosspoints[0];
    const cp1 = crosspoints[1];
    if (cp0 === undefined || cp1 === undefined || equal_v2(cp0, cp1)) {
      return null;
    }
    const v = sub_v2(cp1, cp0);
    const length = L2norm(v);
    const opacity = 1;
    group_opacity = Math.min(opacity_from_length(length), group_opacity);
    if (!is_doubled) {
      lines.push([cp0, cp1, opacity]);
    } else {
      // doubled line, if has head, shorten the line

      const n = normalize(sub_v2(cp0, cp1));
      const d = mul_v2(10, rotate(n, 90));
      const shorten = mul_v2(20, n);
      const p0 = a.heads[0] === "arrow" ? sub_v2(cp0, shorten) : cp0;
      const p1 = a.heads[1] === "arrow" ? add_v2(cp1, shorten) : cp1;
      lines.push([add_v2(p1, d), add_v2(p0, d), opacity]);
      lines.push([sub_v2(p1, d), sub_v2(p0, d), opacity]);
    }
    draw_arrowhead(a.heads[0], cp0, cp1, 0);
    draw_arrowhead(a.heads[1], cp1, cp0, 1);
    // end of (a.items.length === 2)
  } else {
    // a.items.length !== 2
    const angles = crosspoints.flatMap((cp: V2 | undefined) => {
      if (cp === undefined) return [];
      const d = sub_v2(center, cp);
      const th = Math.atan2(d[1], d[0]);
      return [th];
    });
    angles.sort((a: number, b: number) => a - b);

    crosspoints.forEach((cp: V2 | undefined, index: number) => {
      if (cp !== undefined && !equal_v2(center, cp)) {
        draw_arrowhead(a.heads[index], cp, center, index);
        const d = sub_v2(center, cp);
        const length = L2norm(d);
        group_opacity = Math.min(
          opacity_from_length(length) * 2,
          group_opacity
        );

        if (!is_doubled) {
          lines.push([center, cp, 1]);
        } else {
          // double lines
          const n = normalize(d);
          const side = mul_v2(stroke_width, rotate(n, 90));
          const shorten = mul_v2(stroke_width / arrow_tan, n);
          const p0 = a.heads[index] === "arrow" ? add_v2(cp, shorten) : cp;

          const angle = Math.atan2(d[1], d[0]);
          const N = angles.length;
          const i = angles.indexOf(angle);

          const next_angle = angles[(i + 1) % N]!;
          const prev_angle = angles[(i - 1 + N) % N]!;
          const max_shorten = L2norm(d);
          const angle_to_shorten = (th: number) => {
            return Math.min(
              max_shorten,
              stroke_width * (1 / Math.sin(th) + 1 / Math.tan(th))
            );
          };

          const shorten_next = angle_to_shorten(next_angle - angle);
          const shorten_prev = angle_to_shorten(angle - prev_angle);

          const p1n = sub_v2(center, mul_v2(shorten_next, n));
          const p1p = sub_v2(center, mul_v2(shorten_prev, n));
          lines.push([add_v2(p1p, side), add_v2(p0, side), 1]);
          lines.push([sub_v2(p1n, side), sub_v2(p0, side), 1]);
        }
      }
    });
  }

  const is_clickable = false;
  const onClick = undefined;
  const can_edit_label = g.mouseState !== "making_line";
  const is_editing =
    g.editing_line_label !== null &&
    resolve_annotation_ref(g.annotations, g.editing_line_label.target) ===
      annot_index;
  const editing_value = is_editing ? g.editing_line_label!.value : "";

  const openEditDialog = () => {
    updateGlobal((draft) => {
      draft.clicked_annotation = ref_of_annotation(g.annotations, annot_index);
      draft.dialog = "EditAnnotation";
    });
  };

  const openLabelEditor = () => {
    if (!can_edit_label) return;
    // The inline editor is a single-line <input>, which drops newlines and
    // would save the joined text on blur. Multi-line labels open the dialog.
    if (/[\r\n]/.test(current_label)) {
      openEditDialog();
      return;
    }
    updateGlobal((draft) => {
      draft.editing_line_label = {
        target: ref_of_annotation(g.annotations, annot_index),
        initial_value: current_label,
        value: current_label,
      };
      draft.disableHotKey = true;
    });
  };

  const startLabelEdit = (event: ReactMouseEvent<SVGLineElement>) => {
    event.preventDefault();
    event.stopPropagation();
    openLabelEditor();
  };

  const cancelLabelEdit = () => {
    updateGlobal((draft) => {
      draft.editing_line_label = null;
      draft.disableHotKey = false;
    });
  };

  const commitLabelEdit = (value: string) => {
    const label = value.trim();
    let did_change = false;
    updateGlobal((draft) => {
      const edit = draft.editing_line_label;
      draft.editing_line_label = null;
      draft.disableHotKey = false;
      // Another client may have renamed the line while the editor was open.
      if (edit === null || value === edit.initial_value) return;
      const index = resolve_annotation_ref(draft.annotations, edit.target);
      const annotation =
        index === null ? undefined : draft.annotations[index];
      if (annotation !== undefined && annotation.type === "line") {
        if (label === "") {
          if (annotation.label !== undefined) {
            delete annotation.label;
            did_change = true;
          }
        } else if ((annotation.label ?? "") !== label) {
          annotation.label = label;
          did_change = true;
        }
      }
    });
    if (did_change) {
      mark_local_changed();
    }
  };

  const onEditorChange = (event: ChangeEvent<HTMLInputElement>) => {
    const value = event.currentTarget.value;
    updateGlobal((draft) => {
      if (draft.editing_line_label !== null) {
        draft.editing_line_label.value = value;
      }
    });
  };

  const onEditorKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    if (event.key === "Enter") {
      event.preventDefault();
      commitLabelEdit(event.currentTarget.value);
    } else if (event.key === "Escape") {
      event.preventDefault();
      cancelLabelEdit();
    }
  };

  const stopMouseEvent = (event: ReactMouseEvent) => {
    event.stopPropagation();
  };

  // A left press on a line goes on to #canvas, which starts a selection as on
  // empty canvas (#canvas does not capture the pointer for it, see
  // onCanvasMouseDown, so click / dblclick still reach this line). Other
  // buttons stop here: a right click on a line must not start a selection.
  const stopNonPrimaryPointer = (event: ReactPointerEvent) => {
    if (event.button !== 0) {
      event.stopPropagation();
    }
  };

  const onHitContextMenu = (event: ReactMouseEvent<SVGLineElement>) => {
    event.preventDefault();
    event.stopPropagation();
    openEditDialog();
  };

  // A double-tap (touch/pen) on a hit line opens the inline editor; mouse
  // uses onDoubleClick. The pointerup still goes on to #canvas like a left
  // press does (see stopNonPrimaryPointer), which ends its selection.
  const onHitPointerUp = (
    event: ReactPointerEvent<SVGLineElement>,
    hit_index: number
  ) => {
    stopNonPrimaryPointer(event);
    if (event.pointerType === "mouse") return;
    const key = `${annot_index}-${hit_index}`;
    const now = Date.now();
    const last = lineLabelLastTap.get(key) ?? 0;
    if (now - last < DOUBLE_TAP_MS) {
      lineLabelLastTap.delete(key);
      event.preventDefault();
      openLabelEditor();
    } else {
      lineLabelLastTap.set(key, now);
    }
  };

  // The inline editor keeps its presses: they must not reach #canvas.
  const stopPointerEvent = (event: ReactPointerEvent) => {
    event.stopPropagation();
  };

  const custom_opacity = a.custom?.opacity ?? 0.2;

  const result = lines.map(([p1, p2, op], index) => {
    return Line(
      p1,
      p2,
      onClick,
      `line-${annot_index}-${index}`,
      stroke_width,
      1, // was: opacity * op,
      is_clickable
    );
  });

  const hit_stroke_width = Math.max(stroke_width + 12, 16);
  const hitElements = can_edit_label && !is_editing
    ? lines.map(([p1, p2], index) => {
        const [x1, y1] = p1;
        const [x2, y2] = p2;
        return (
          <line
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke="transparent"
            strokeWidth={hit_stroke_width}
            strokeLinecap="round"
            pointerEvents="stroke"
            data-line-hit=""
            onPointerDown={stopNonPrimaryPointer}
            onPointerUp={(event) => onHitPointerUp(event, index)}
            onMouseDown={stopMouseEvent}
            onMouseUp={stopMouseEvent}
            onClick={stopMouseEvent}
            onDoubleClick={startLabelEdit}
            onContextMenu={onHitContextMenu}
            style={{ cursor: "text" }}
            data-testid={`line-label-hit-${annot_index}-${index}`}
            key={`line-label-hit-${annot_index}-${index}`}
          />
        );
      })
    : null;

  const labelElement = current_label && !is_editing ? (
    <AnnotationLabel position={center} label={current_label} />
  ) : null;

  const editor_width = Math.max(
    90,
    Math.min(260, editing_value.length * 8 + 32)
  );
  const editor_height = 28;
  const editorElement = is_editing ? (
    <foreignObject
      x={center[0] - editor_width / 2}
      y={center[1] - editor_height / 2}
      width={editor_width}
      height={editor_height}
      style={{ overflow: "visible", pointerEvents: "auto" }}
    >
      <input
        autoFocus
        data-testid={`line-label-editor-${annot_index}`}
        value={editing_value}
        onBlur={(event) => commitLabelEdit(event.currentTarget.value)}
        onChange={onEditorChange}
        onFocus={(event) => {
          event.currentTarget.select();
          // bring the inline editor above the iPad soft keyboard
          event.currentTarget.scrollIntoView({ block: "center", inline: "center" });
        }}
        onKeyDown={onEditorKeyDown}
        onMouseDown={stopMouseEvent}
        onMouseUp={stopMouseEvent}
        onClick={stopMouseEvent}
        onPointerDown={stopPointerEvent}
        onPointerUp={stopPointerEvent}
        style={{
          background: "white",
          border: "1px solid #555",
          borderRadius: "3px",
          boxShadow: "0 1px 4px rgba(0, 0, 0, 0.25)",
          boxSizing: "border-box",
          color: "black",
          fontSize: "12px",
          height: "24px",
          lineHeight: "20px",
          outline: "none",
          padding: "1px 4px",
          textAlign: "center",
          width: "100%",
        }}
      />
    </foreignObject>
  ) : null;

  return {
    visual: (
      <g key={`line-${annot_index}`}>
        <g opacity={custom_opacity * group_opacity}>
          {result}
          {labelElement}
        </g>
        {editorElement}
      </g>
    ),
    hit:
      hitElements === null ? null : (
        <g key={`line-hit-${annot_index}`}>{hitElements}</g>
      ),
  };
};
