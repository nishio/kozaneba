import { convert_bounding_box_screen_to_world } from "../dimension/convert_bounding_box_screen_to_world";
import { get_item_bounding_box } from "../dimension/get_bounding_box";
import { isOverlap } from "../dimension/isOverlap";
import { selection_range_to_bounding_box } from "../dimension/selection_range_to_bounding_box";
import { TRect } from "../dimension/TRect";
import { TScreenCoord } from "../dimension/world_to_screen";
import { TItemId } from "../Global/TItemId";
import { updateGlobal } from "../Global/updateGlobal";
import { get_client_pos } from "./get_client_pos";
import { TInputEvent, uses_touch_slop, within_touch_slop } from "./input_event";

let pending_touch_tap = false;

export function start_selecting(event: TInputEvent<HTMLDivElement>) {
  const [x, y] = get_client_pos(event);
  pending_touch_tap = uses_touch_slop(event);
  updateGlobal((g) => {
    if (g.selected_items.length > 0) g.selected_items = [];
    g.selectionRange = { left: x, top: y, width: 0, height: 0 };
    g.mouseState = "selecting";
  });
}

export function resize_selection(range: TRect, [x, y]: TScreenCoord) {
  const width = x - range.left;
  const height = y - range.top;
  if (pending_touch_tap && within_touch_slop(width, height)) return;
  // After the drag begins the user can shrink the range back to any size.
  pending_touch_tap = false;
  range.width = width;
  range.height = height;
}

export function finish_selecting(
  event: TInputEvent<HTMLDivElement>
) {
  updateGlobal((g) => {
    resize_selection(g.selectionRange, get_client_pos(event));

    if (g.selectionRange.width === 0 && g.selectionRange.height === 0) {
      // not selected
      g.is_selected = false;
      g.mouseState = "";
      return;
    }
    const sr = convert_bounding_box_screen_to_world(
      selection_range_to_bounding_box(g.selectionRange)
    );
    const selected_items = [] as TItemId[];
    g.drawOrder.forEach((id) => {
      if (isOverlap(sr, get_item_bounding_box(id))) {
        selected_items.push(id);
      }
    });
    g.selected_items = selected_items;
    g.mouseState = "";
    g.is_selected = true;
    if (selected_items.length === 0) {
      g.is_selected = false;
      g.selectionRange = { top: 0, left: 0, width: 0, height: 0 };
    }
  });
}
