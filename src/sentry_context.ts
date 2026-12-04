import { State } from "reactn/default";

// What an error report carries about the app state. Only counts and flags:
// no ba id, title, writers (uids) or kozane text, because anyone who knows
// the id of an anyone_writable ba can edit it.
export const sentry_context = (g: State) => {
  return {
    dialog: g.dialog,
    status: g.statusBar.type,
    signed_in: g.user !== null,
    is_cloud: g.cloud_ba !== "",
    is_local_change: g.is_local_change,
    num_items: Object.keys(g.itemStore).length,
    num_top_level: g.drawOrder.length,
    scale: g.scale,
  };
};

// The URL hash holds the ba id too (#edit=<id>, #view=<id>). The SDK collects
// location.href by itself, so the URLs it sends go through this. It keeps the
// names of the hash parameters App reads (which page it was: #edit, #view,
// #blank&record, ...) and drops their values and any other name, except
// values that are not ids (#blank&record=sample replays the sample).
const HASH_NAMES = ["blank", "tinysample", "new", "edit", "view", "record"];
const KEPT_VALUES: Record<string, string[]> = { record: ["sample"] };
export const url_for_sentry = (url: string) => {
  const i = url.indexOf("#");
  if (i === -1 || i === url.length - 1) return url;
  const parts: string[] = [];
  new URLSearchParams(url.slice(i + 1)).forEach((value, name) => {
    if (!HASH_NAMES.includes(name)) return;
    parts.push(KEPT_VALUES[name]?.includes(value) ? `${name}=${value}` : name);
  });
  return url.slice(0, i) + (parts.length > 0 ? `#${parts.join("&")}` : "");
};

// The input device matters for touch bugs (iPad, pen), which are hard to
// reproduce from a stack trace alone.
export const device_context = () => {
  const mq = (q: string) =>
    typeof window.matchMedia === "function" && window.matchMedia(q).matches;
  return {
    max_touch_points: navigator.maxTouchPoints ?? 0,
    pointer_coarse: mq("(pointer: coarse)"),
    hover_none: mq("(hover: none)"),
    standalone: mq("(display-mode: standalone)"),
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    dpr: window.devicePixelRatio,
  };
};
