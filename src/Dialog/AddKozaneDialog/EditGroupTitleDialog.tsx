import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
} from "@mui/material";
import React, { useRef, useState } from "react";
import { getGlobal, setGlobal, useGlobal } from "reactn";
import { finishButtons } from "../../App/hotKey";
import { close_menu_and_dialog } from "../../utils/close_menu";
import { mark_local_changed } from "../../utils/mark_local_changed";
import { get_item } from "../../utils/get_item";
import { TItemId } from "../../Global/TItemId";
import { updateGlobal } from "../../Global/updateGlobal";
import { get_group_title } from "../../Group/Group";
import { TGroupItem } from "../../Global/TGroupItem";
import { move_front } from "../../utils/move_front";
import { normalize_group_position } from "../../utils/normalize_group_position";
import { remove_empty_untitled_groups } from "../../utils/remove_empty_untitled_groups";
import { forget_missing_ids } from "../../utils/forget_missing_ids";

export const EditGroupTitleDialog = () => {
  const [dialog] = useGlobal("dialog");
  const [id] = useGlobal("clicked_target");
  if (dialog !== "EditGroupTitle") return null;
  const group = getGlobal().itemStore[id];
  if (group?.type !== "group") return null;
  return <GroupTitleForm key={id} group={group} />;
};

const GroupTitleForm = ({ group }: { group: TGroupItem }) => {
  const { id } = group;
  // A textarea presents CRLF and CR from an imported title as LF.
  const [initialTitle] = useState(() => get_group_title(group).replace(/\r\n?/g, "\n"));
  const textarea = useRef<HTMLTextAreaElement>(null);
  const onClose = () => {
    setGlobal({ dialog: "" });
  };

  const onEditGroupTitle = () => {
    if (textarea.current === null) return;
    const multiline = textarea.current.value;
    // The board can receive a different title while this form is open.
    if (multiline !== initialTitle && getGlobal().itemStore[id]?.type === "group") {
      let survivor: TItemId | null = id;
      updateGlobal((g) => {
        const x = get_item(g, id);
        if (x.text === multiline) return;
        x.text = multiline;
        survivor = remove_empty_untitled_groups(g, id, { keepConnectedGroups: true });
        if (survivor !== id) {
          if (survivor !== null) normalize_group_position(survivor, g);
          forget_missing_ids(g);
        }
      });
      if (survivor !== null) move_front(survivor);
      mark_local_changed();
    }
    close_menu_and_dialog();
  };
  finishButtons["EditGroupTitleDialog"] = onEditGroupTitle;

  const fullScreen = false;
  // It was true, good for edit large contents
  // Now it is false, good for tutorial player understand it is a dialog
  // It might better to be changeable in future.
  return (
    <Dialog
      open
      fullWidth={true}
      fullScreen={fullScreen}
      onClose={onClose}
      data-testid="edit-group-title-dialog"
    >
      <DialogTitle id="form-dialog-title">Edit Group Title</DialogTitle>
      <DialogContent style={{ padding: "0px 24px" }}>
        {/* <DialogContentText>...</DialogContentText> */}
        <div style={{ display: "flex" }}>
          <div style={{ flexGrow: 1 }}>
            <textarea
              autoFocus
              id="multiline"
              style={{
                width: "calc(100% - 10px)",
                backgroundColor: "#eee",
                border: "none",
              }}
              rows={1}
              data-testid="textarea"
              ref={textarea}
              defaultValue={initialTitle}
            />
          </div>
        </div>
      </DialogContent>
      <DialogActions>
        <Button color="primary" onClick={onClose}>
          Close
        </Button>
        <Button
          color="primary"
          onClick={onEditGroupTitle}
          data-testid="edit-group-title-button"
        >
          Save Change
        </Button>
      </DialogActions>
    </Dialog>
  );
};
