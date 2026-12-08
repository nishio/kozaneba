import { getGlobal } from "reactn";
import { V2 } from "../dimension/V2";
import { screen_to_world, TWorldCoord } from "../dimension/world_to_screen";
import { TItemId } from "../Global/TItemId";
import { updateGlobal } from "../Global/updateGlobal";
import { highlight_parent } from "../Group/highlight_group";
import { reset_selection } from "../Selection/reset_selection";
import { dev_log } from "../utils/dev";
import { set_target } from "./fast_drag_manager";
import { get_client_pos } from "./get_client_pos";
import { pinch_pointer_down } from "./pinch_gesture";
import {
  get_button,
  should_ignore_compat_mouse_event,
  TInputEvent,
} from "./input_event";

export const onGenericMouseDown = <T extends HTMLElement>(
  event: TInputEvent<T>,
  value: { id: TItemId; position: V2 }
) => {
  if (should_ignore_compat_mouse_event(event)) return;
  // A finger on a kozane/group counts toward a pinch like one on #canvas; a
  // second finger here switches to the pinch instead of starting a drag.
  if (pinch_pointer_down(event)) {
    event.stopPropagation();
    return;
  }
  if (get_button(event) === 1 /* middle mouse button */) {
    // ignore
    return;
  }

  dev_log(`onGenericMouseDown id:${value.id}`);
  const g = getGlobal();
  if (g.is_selected) {
    // Clear the selection at the outermost item so no enclosing group starts
    // dragging on this same press. Let the press reach the canvas as usual.
    if (g.drawOrder.includes(value.id)) reset_selection();
    return;
  }
  set_target(event);
  updateGlobal((g) => {
    const [x, y] = value.position;
    const [cx, cy] = screen_to_world(get_client_pos(event));
    g.dragstart_position = [cx - x, cy - y] as TWorldCoord;
    g.drag_target = value.id;
    dev_log("drag_target", value.id);
  });

  highlight_parent(value.id, true);

  event.stopPropagation();
};
