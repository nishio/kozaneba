import React from "react";
import { TScreenCoord } from "../dimension/world_to_screen";

export type TInputEvent<T extends Element = HTMLDivElement> =
  | React.MouseEvent<T>
  | React.DragEvent<T>
  | React.PointerEvent<T>
  | React.TouchEvent<T>;

export const uses_touch_slop = (event: TInputEvent<Element>) =>
  "pointerType" in event && Boolean(event.pointerType) && event.pointerType !== "mouse";

// A touch or pen can jitter this far, in screen pixels, before it starts a drag.
export const within_touch_slop = (dx: number, dy: number) => Math.hypot(dx, dy) < 8;

const COMPAT_MOUSE_EVENT_WINDOW_MS = 700;
let last_pointer_event_at = 0;

const is_pointer_event = (event: TInputEvent<Element>): event is React.PointerEvent<Element> => {
  return "pointerId" in event;
};

export const should_ignore_compat_mouse_event = (
  event: TInputEvent<Element>
): boolean => {
  if (is_pointer_event(event)) {
    last_pointer_event_at = Date.now();
    return false;
  }
  return Date.now() - last_pointer_event_at < COMPAT_MOUSE_EVENT_WINDOW_MS;
};

export const get_client_pos = (event: TInputEvent<Element>): TScreenCoord => {
  if ("changedTouches" in event && event.changedTouches.length > 0) {
    const touch = event.changedTouches[0]!;
    return [touch.clientX, touch.clientY] as TScreenCoord;
  }
  if ("clientX" in event) {
    return [event.clientX, event.clientY] as TScreenCoord;
  }
  return [0, 0] as TScreenCoord;
};

export const get_button = (event: TInputEvent<Element>): number => {
  if ("button" in event) {
    return event.button;
  }
  return 0;
};
