import { getGlobal } from "reactn";
import { kozaneba } from "../API/KozanebaAPI";
import { db } from "./init_firebase";
import { DocData } from "./FirebaseShortTypename";
import { state_to_docdate } from "./state_to_docdate";
import { if_not_in_writer_add_self } from "./if_not_in_writer_add_self";
import { not_login_then_show_dialog } from "./not_login_then_show_dialog";
import { set_status } from "../utils/set_status";
import { add_backup } from "./backup_store";
import { dev_log } from "../utils/dev";
import { updateGlobal } from "../Global/updateGlobal";
import {
  as_version,
  begin_write,
  end_write,
  is_write_pending,
  same_document,
  snapshot_document,
  version_origin,
} from "./sync_version";

// Thrown inside the transaction: the server doc is not the version this tab
// is based on, so writing would overwrite someone else's work.
class SaveConflict extends Error {}

// Retry for errors that are about the connection, not the data. A
// transaction needs the server (it is not queued offline like set()).
export const SAVE_RETRY = { first_ms: 2000, max_ms: 60000 };
const TRANSIENT = new Set(["unavailable", "deadline-exceeded", "aborted"]);
let retry: { ba: string; timer: ReturnType<typeof setTimeout> } | null = null;
let backoff = { ba: "", count: 0 };

export const has_pending_retry = (ba: string) => retry !== null && retry.ba === ba;

// A retry reads the currently open board. Keep the original while its
// unsaved edits are still in memory, before switching to the new board.
export const back_up_before_switch = (next_ba: string) => {
  const g = getGlobal();
  if (g.cloud_ba === next_ba || retry === null || retry.ba !== g.cloud_ba) return;
  local_save(g.cloud_ba, state_to_docdate(g), true);
  clearTimeout(retry.timer);
  retry = null;
};

export const save = () => {
  dev_log("update save");
  if (not_login_then_show_dialog()) {
    // A timer or the online event may have consumed the retry. The watcher
    // keeps this edit protected and submits it when the user signs in.
    updateGlobal((g) => { g.is_local_change = true; });
    return;
  }
  const ba = getGlobal().cloud_ba;
  if (getGlobal().save_conflict === ba) {
    // Do not write while in conflict; keep what this tab has.
    local_save(ba, state_to_docdate(getGlobal()), true);
    return;
  }
  set_status("uploading");
  if_not_in_writer_add_self();

  const doc = snapshot_document(state_to_docdate(getGlobal()));
  local_save(ba, doc);
  write_if_not_changed(ba, doc);
};

const write_if_not_changed = (ba: string, doc: DocData) => {
  const version = doc.last_updated as number;
  begin_write(ba, doc);
  const ref = db.collection("ba").doc(ba);
  db.runTransaction(async (t) => {
    const snap = await t.get(ref);
    // A newer edit from this tab may already be confirmed, and the tab
    // may since have adopted another editor's version as its new base.
    if (!is_write_pending(ba, doc)) return false;
    if (!snap.exists) throw new SaveConflict("the Ba is not on the server");
    const server = snap.data();
    const server_version = as_version(server?.last_updated);
    if (server === undefined || server_version === undefined) {
      throw new SaveConflict("no valid server version");
    }
    const origin = version_origin(ba, server);
    if (origin === "other") {
      throw new SaveConflict(`server has ${server_version}`);
    }
    if (origin === "own" && server_version >= version) {
      if (server_version === version && !same_document(doc, server)) {
        throw new SaveConflict("same last_updated, different content");
      }
      // a newer save of this tab is already there (commits out of order), or
      // this same version is (a retry sent it again while the first send was
      // still in flight). Writing it again would make the listeners of other
      // tabs see this older version after a newer one they saved themselves.
      return false;
    }
    t.set(ref, doc);
    return true;
  })
    .then((wrote) => {
      end_write(ba, doc, wrote);
      if (getGlobal().cloud_ba !== ba) return;
      // an older save's ack must not mark a newer edit as saved
      const g = getGlobal();
      if (g.save_conflict === ba || doc.last_updated !== g.last_updated ||
        !same_document(doc, state_to_docdate(g))) return;
      backoff = { ba, count: 0 };
      if (retry?.ba === ba) {
        clearTimeout(retry.timer);
        retry = null;
      }
      updateGlobal((g) => {
        g.statusBar.type = "done";
        g.save_error = "";
      });
    })
    .catch((e: { code?: string; message?: string }) => {
      if (!end_write(ba, doc, false, e.code !== undefined && TRANSIENT.has(e.code))) return;
      if (e instanceof SaveConflict) {
        dev_log("save conflict", e.message);
        on_save_conflict(ba, doc);
        return;
      }
      if (getGlobal().cloud_ba !== ba) {
        // A retry would read the open board. Keep the failed board's edits
        // in its backup without changing the open board's timer or status.
        if (!kozaneba.constants.to_make_local_backup) local_save(ba, doc, true);
        return;
      }
      if (e.code !== undefined && TRANSIENT.has(e.code)) {
        schedule_retry(ba);
        updateGlobal((g) => {
          g.statusBar.type = "text";
          g.statusBar.text = "offline: not saved yet, retrying";
        });
        return;
      }
      // Do not re-mark is_local_change here: the watcher would retry at once
      // and loop on a permanent error. The next edit retries.
      // keep what could not be saved (already done when backups are on)
      if (!kozaneba.constants.to_make_local_backup) local_save(ba, doc, true);
      updateGlobal((g) => {
        g.statusBar.type = "text";
        g.statusBar.text = "not saved";
        g.save_error = save_error_message(e);
      });
    });
};

const schedule_retry = (ba: string) => {
  if (retry !== null) clearTimeout(retry.timer);
  if (backoff.ba !== ba) backoff = { ba, count: 0 };
  const ms = Math.min(SAVE_RETRY.first_ms * 2 ** backoff.count, SAVE_RETRY.max_ms);
  backoff.count++;
  retry = {
    ba,
    timer: setTimeout(() => {
      retry = null;
      if (getGlobal().cloud_ba !== ba) return;
      save(); // writes the latest state, not the failed one
    }, ms),
  };
};

// Back online: retry now instead of waiting for the timer.
if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    if (retry === null) return;
    const ba = retry.ba;
    clearTimeout(retry.timer);
    retry = null;
    if (getGlobal().cloud_ba === ba) save();
  });
}

// The server has a version this tab did not see (another device or tab saved
// in between). Keep this tab's state locally and let the user choose; see
// SaveConflictAlert.
export const on_save_conflict = (ba: string, doc: DocData) => {
  local_save(ba, doc, true);
  updateGlobal((g) => {
    if (g.cloud_ba !== ba) return;
    g.save_conflict = ba;
    g.statusBar.type = "text";
    g.statusBar.text = "not saved (conflict)";
  });
};

const save_error_message = (e: { code?: string; message?: string }) => {
  if (e.code === "invalid-argument") {
    return "Could not save: the Ba is too large (over 1 MiB). Remove some items or export it as JSON.";
  }
  if (e.code === "permission-denied") {
    return "Could not save: you do not have permission to write this Ba.";
  }
  return `Could not save: ${e.message ?? e.code ?? "unknown error"}`;
};

const local_save = (ba: string, doc: DocData, force = false) => {
  if (force || kozaneba.constants.to_make_local_backup) {
    add_backup(ba, doc);
  }
};
