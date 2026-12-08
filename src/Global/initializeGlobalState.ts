import { TUser } from "../Cloud/init_firebase";
import { TWorldCoord } from "../dimension/world_to_screen";
import { TDialog } from "./TDialog";
import { TAnnotation } from "./TAnnotation";
import { TItem } from "./TItem";
import { TItemId } from "./TItemId";
import { TMenu } from "./TMenu";
import { TStatusType } from "./TStatusType";
import { TAnnotationRef } from "../utils/annotation_ref";

export type TCloudSaveAction = "resume" | "create" | "copy";

export const INITIAL_GLOBAL_STATE = {
  drawOrder: [] as TItemId[],
  itemStore: {} as { [id: string]: TItem },
  scale: 1,
  trans_x: 0,
  trans_y: 0,

  dialog: "" as TDialog,
  cloud_save_request: null as { ba: string; action: TCloudSaveAction } | null,
  menu: "" as TMenu,
  menu_anchor: null as TMenuAnchor,

  dragstart_position: [0, 0] as TWorldCoord,
  drag_target: "" as TDragTarget,
  selectionRange: { top: 0, left: 0, width: 0, height: 0 },
  selected_items: [] as TItemId[],
  is_selected: false,
  mouseState: "" as TMouseState,
  clicked_target: "" as "" | TItemId,
  // the line EditAnnotationDialog edits (resolved again on every render)
  clicked_annotation: null as TAnnotationRef | null,

  statusBar: { text: "", type: "no-connection" as TStatusType },
  user: null as TUser,
  cloud_ba: "",
  usingFirestoreEmulator: false,
  last_updated: 0,
  is_local_change: false,

  in_tutorial: false,
  tutorial_page: 0,
  // Help has more pages (TOC + tutorial + others) than Tutorial, so it keeps
  // its own page number; sharing tutorial_page crashed TutorialDialog.
  help_page: 0,

  show_devmenu: true,
  fix_timestamp_for_test: null as null | number,
  fix_ba_for_test: "",

  add_kozane_text: "",

  title: "",
  writers: [] as string[],
  anyone_writable: true,

  disableHotKey: false,

  annotations: [] as TAnnotation[],
  editing_line_label: null as TEditingLineLabel,

  scrapbox: "" as string,
  language: window.navigator.language,
  print_mode: false,
  did_warn_over_capacity: false,
  save_error: "",
  // cloud_ba whose save was stopped because the server has a version from
  // elsewhere (another device / tab); "" when there is none
  save_conflict: "",

  line_start: "" as "" | TItemId,
  line_type: "line" as TLineType,
};

// Implicit Mouse Mode
type TDragTarget = "" | "selection" | TItemId;
type TMouseState = "" | "selecting" | "middle_dragging" | "making_line";
export type TLineType =
  | "line"
  | "arrow"
  | "double_heads"
  | "double_lines"
  | "delete";
type TEditingLineLabel = null | {
  target: TAnnotationRef;
  initial_value: string;
  value: string;
};

type TMenuAnchor = null | Element;

type TYPE_GLOBAL_STATE = typeof INITIAL_GLOBAL_STATE;

declare module "reactn/default" {
  export interface State extends TYPE_GLOBAL_STATE {}
}
