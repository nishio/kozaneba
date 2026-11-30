import { getGlobal } from "reactn";
import { updateGlobal } from "../Global/updateGlobal";
import { db } from "./init_firebase";
import { back_up_before_switch } from "./save";
import { DocData, DocRef } from "./FirebaseShortTypename";
import { set_up_read_subscription } from "./set_up_read_subscription";
import { note_server_version, snapshot_document } from "./sync_version";


export const save_new = (data: DocData) => {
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

  p.then((docRef: DocRef) => {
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
      if (g.title === title_before_creation) g.title = doc.title;
      // The document sent at creation is the base for any intervening edit.
      note_server_version(docRef.id, doc);
      window.location.hash = `edit=${docRef.id}`;
      set_up_read_subscription(g.cloud_ba);
    });
  });
};
