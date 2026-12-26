import { State } from "reactn/default";
import { TItemId } from "../Global/TItemId";
import { TAnnotation } from "../Global/TAnnotation";

export const update_annotation_after_deletion = (g: State, id: TItemId) => {
  const new_annotation: TAnnotation[] = [];
  g.annotations.forEach((a) => {
    if (a.type === "line") {
      const items = a.items;
      if (items.includes(id)) {
        a.items = items.filter((endpoint) => endpoint !== id);
        a.heads = a.heads.filter((_, i) => items[i] !== id);
      }
      if (a.items.length < 2) {
        // delete
        return;
      }
    }
    new_annotation.push(a);
  });
  g.annotations = new_annotation;
};
