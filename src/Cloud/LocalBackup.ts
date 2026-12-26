import { getGlobal } from "reactn";
import { date_to_str } from "../utils/date_to_str";
import { fit_to_contents } from "../utils/fit_to_contents";
import { report_nest_repair } from "../utils/repair_nest";
import { read_doc } from "./FirestoreIO";
import { save_new } from "./save_new";
import { local_db } from "./backup_store";

// The Dexie database is in backup_store.ts; these are the console helpers.
export { local_db } from "./backup_store";
export type { IBackup } from "./backup_store";

export const show_backup = () => {
  const g = getGlobal();
  local_db.backup
    .where("cloud_ba")
    .equals(g.cloud_ba)
    .toArray()
    .then((xs) => {
      console.table(
        xs.map((x) => {
          return {
            id: x.id,
            last_updated: date_to_str(x.last_updated),
            size: x.json.length,
          };
        })
      );
    });
};

export const save_backup_as_new = async (id: number, open = true) => {
  const row = await local_db.backup
    .where("id")
    .equals(id)
    .first();
  if (row === undefined) {
    console.error("not found");
    return;
  }

  const doc = JSON.parse(row.json);
  const { state, nest_report } = read_doc(doc);
  await save_new(doc, state);
  report_nest_repair(nest_report, "backup");
  fit_to_contents();
};
