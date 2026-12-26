import { getGlobal } from "reactn";
import { redraw } from "../../API/redraw";
import { get_center_of_screen } from "../../dimension/get_center_of_screen";
import { RTAnnotation, TAnnotation } from "../../Global/TAnnotation";
import { RTItem, TItem } from "../../Global/TItem";
import { updateGlobal } from "../../Global/updateGlobal";
import { GroupItem } from "../../Group/GroupItem";
import { create_new_itemid } from "../create_new_itemid";
import { normalize_group_position } from "../normalize_group_position";
import { check_all_items } from "./check_all_items";
import { isString } from "../is_string";
import { TItemId } from "../../Global/TItemId";
import { repair_nest, report_nest_repair } from "../repair_nest";

export const do_kozaneba_v4 = (j: JSON_KozanebaV4) => {
  if (!Array.isArray(j.drawOrder)) {
    console.error("drawOrder should be an Array", j.drawOrder);
    return false;
  }
  if (
    !check_all_items(
      j.drawOrder,
      isString,
      "an item of drawOrder should be string"
    )
  ) {
    return false;
  }
  if (typeof j.itemStore !== "object") {
    console.error("itemStore should be an Object", typeof j.itemStore);
    return false;
  }
  // A cycle made visit recurse until the stack overflowed, and a duplicate
  // kept its id, so the same item was placed twice. (Lines are checked
  // below; repair_nest only looks at lines whose items are an array.)
  const has_lines = Array.isArray(j.annotation);
  const { nest, report } = repair_nest({
    itemStore: j.itemStore,
    drawOrder: j.drawOrder,
    annotations: has_lines ? j.annotation : undefined,
  });
  report_nest_repair(report, "json");
  j = {
    ...j,
    itemStore: nest.itemStore,
    drawOrder: nest.drawOrder,
    annotation: has_lines ? nest.annotations! : j.annotation,
  };

  const id_map = new Map<string, TItemId>();
  const current = getGlobal();
  // A timestamp can already be an id on the board or in the pasted data.
  const unused_id = () => {
    let id = create_new_itemid();
    while (id in current.itemStore || id in j.itemStore) {
      id = create_new_itemid();
    }
    return id;
  };
  const to_add: TItem[] = [];
  const visit = (old_id: string): TItemId => {
    let id: TItemId;
    if (current.itemStore[old_id] !== undefined) {
      id = unused_id();
    } else {
      id = old_id as TItemId;
    }
    id_map.set(old_id, id);
    const item = j.itemStore[old_id]!;
    const new_item = { ...item, id };
    if (new_item.type === "group") {
      new_item.items = new_item.items.map(visit);
    }
    to_add.push(new_item);
    return id;
  };
  const new_items = j.drawOrder.map(visit);

  if (!check_all_items(to_add, RTItem.guard, "invalid item:")) {
    return false; // not succeeded
  }

  if (j.annotation !== undefined) {
    if (!Array.isArray(j.annotation)) {
      console.error("annotation should be an Array", j.annotation);
      return false;
    }
    const valid_line = (line: unknown) =>
      RTAnnotation.guard(line) &&
      line.items.length >= 2 &&
      line.items.every((id) => id_map.has(id));
    if (!check_all_items(j.annotation, valid_line, "invalid annotation:")) {
      return false; // not succeeded
    }
  } else {
    j.annotation = [];
  }
  const annotation = j.annotation.map((a) => {
    return {
      ...a,
      items: a.items.map((old_id) => id_map.get(old_id)!),
    };
  });
  const group = new GroupItem(unused_id());
  group.items = new_items;
  const center = get_center_of_screen();
  updateGlobal((g) => {
    to_add.forEach((item) => {
      g.itemStore[item.id] = item;
    });
    g.itemStore[group.id] = group;
    g.drawOrder.push(group.id);
    normalize_group_position(group.id, g);
    group.position = center;
    annotation.forEach((line) => g.annotations.push(line));
  });
  redraw();
  return true;
};

type JSON_KozanebaV4 = {
  format: string;
  version: 4;
  itemStore: { [key: string]: TItem };
  drawOrder: TItemId[];
  annotation: TAnnotation[];
};
