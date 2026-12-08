import { getGlobal } from "reactn";
import type { State } from "reactn/default";
import { updateGlobal } from "../Global/updateGlobal";
import { forget_missing_ids } from "../utils/forget_missing_ids";
import { db } from "./init_firebase";
import { back_up_before_switch } from "./save";
import { DocData, DocRef } from "./FirebaseShortTypename";
import { set_up_read_subscription } from "./set_up_read_subscription";
import { note_server_version, snapshot_document } from "./sync_version";


export const save_new = (data: DocData, backup_state?: Partial<State>) => {
  const doc = snapshot_document(data);
  const g = getGlobal();
  const title_before_creation = g.title;

  let p;
  if (g.fix_ba_for_test === "") {
    p = db.collection("ba").add(doc);
  } else {
    const docRef = db.collection("ba").doc(g.fix_ba_for_test);
    p = docRef.set(doc).then(() => docRef);
  }

  return p.then((docRef: DocRef) => {
    back_up_before_switch(docRef.id);
    updateGlobal((g) => {
      g.statusBar.type = "done";
      g.save_error = "";
      g.save_conflict = "";
      g.cloud_ba = docRef.id;
      // Cloud Save and Make Copy give the creator ownership. Make Copy also
      // supplies a new title, unless the user renamed the board while waiting.
      g.writers = [...doc.writers];
      g.anyone_writable = doc.anyone_writable;
      if (backup_state) {
        // A different board is being opened. Adopt its contents together
        // with its ID, before the watcher or the first snapshot can run.
        Object.assign(g, { title: "", annotations: [], scrapbox: "", last_updated: 0 }, backup_state);
        g.is_local_change = false;
        forget_missing_ids(g);
      } else {
        if (g.title === title_before_creation) g.title = doc.title;
        // Edits made while waiting (physics moves too) went to the original
        // board. What is on the screen becomes the new board: save it there.
        if (g.last_updated !== doc.last_updated) g.is_local_change = true;
      }
      // The document sent at creation is the base for any intervening edit.
      note_server_version(docRef.id, doc);
      window.location.hash = `edit=${docRef.id}`;
      set_up_read_subscription(g.cloud_ba);
    });
  });
};
