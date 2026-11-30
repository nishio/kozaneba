import { getGlobal, setGlobal } from "reactn";
import { fit_to_contents } from "../utils/fit_to_contents";
import { mark_local_changed } from "../utils/mark_local_changed";
import { forget_missing_ids } from "../utils/forget_missing_ids";
import { updateGlobal } from "../Global/updateGlobal";
import { add_backup, get_backup_doc } from "./backup_store";
import { read_doc } from "./FirestoreIO";
import { report_nest_repair } from "../utils/repair_nest";
import { state_to_docdate } from "./state_to_docdate";

// Loads a local backup into the canvas. It does not write the cloud doc
// itself: the restored contents are an ordinary local change, so the usual
// save path (LocalChangeWatcher -> save) writes them, with the current
// title / writers / sharing of the Ba.
// The current contents are backed up first, so a restore can be undone from
// the same list.
export const restore_backup = async (id: number): Promise<boolean> => {
  const doc = await get_backup_doc(id);
  if (doc === null) return false;
  const { state: restored, nest_report } = read_doc(doc);
  const g = getGlobal();
  const undo_id = await add_backup(g.cloud_ba, state_to_docdate(g), Date.now(), "before_restore");
  if (undo_id === null) return false;
  await setGlobal({
    itemStore: restored.itemStore ?? {},
    drawOrder: restored.drawOrder ?? [],
    annotations: restored.annotations ?? [],
  });
  report_nest_repair(nest_report, "backup");
  updateGlobal(forget_missing_ids);
  setGlobal(fit_to_contents());
  mark_local_changed();
  return true;
};
