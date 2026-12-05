import { useGlobal } from "reactn";
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
} from "@mui/material";
import { authui } from "../Cloud/FirestoreIO";
import { ensureFirebaseUiCss } from "../Cloud/ensureFirebaseUiCss";
import { signInAsAnonymousUser } from "../Cloud/signInAsAnonymousUser";
import { close_menu_and_dialog } from "../utils/close_menu";
import { initial_save } from "../Cloud/initial_save";
import { can_write, is_cloud } from "../utils/can_write";
import { useEffect } from "react";
import { GoogleAuthProvider } from "../Cloud/init_firebase";
import { dev_log } from "../utils/dev";

// After signing in, save where the user is. On a Ba the user can write (one
// opened from a link while anyone_writable), LocalChangeWatcher saves the edit
// into that Ba once the user is set, and the user becomes one of its writers.
// initial_save makes a new Ba: it is for a board that is not on the cloud yet,
// and for a view-only Ba (the main menu saves it as a new Ba of the user's).
// Calling it on a writable shared Ba moved the tab to a new Ba of its own, so
// later edits never reached the shared one.
const save_after_sign_in = () => {
  if (!(is_cloud() && can_write())) initial_save();
  close_menu_and_dialog();
};

export const CloudSaveDialog = () => {
  const [dialog] = useGlobal("dialog");
  const open = dialog === "CloudSave";
  useEffect(() => {
    dev_log("CloudSaveDialog open:", open);
  }, [open]);

  const onClose = () => {
    close_menu_and_dialog();
  };
  const onContinue = () => {
    signInAsAnonymousUser().then(save_after_sign_in);
  };
  useEffect(() => {
    if (!open) return;
    ensureFirebaseUiCss();
    authui.reset();
    authui.start("#could-save-firebaseui-auth-container", {
      signInOptions: [GoogleAuthProvider.PROVIDER_ID],
      tosUrl: undefined,
      privacyPolicyUrl: undefined,
      signInFlow: "popup",
      callbacks: {
        signInSuccessWithAuthResult: () => {
          save_after_sign_in();
          return false; // mean: no redirect
        },
      },
    });
  }, [open]);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      data-testid="cloud-save-dialog"
      keepMounted={true}
    >
      <DialogTitle id="form-dialog-title">Cloud Save</DialogTitle>
      <DialogContent style={{ padding: "0px 24px" }}>
        To save on cloud, you need an account. You can sign in with Google
        account, or continue as an anonymous user.
        <div id="could-save-firebaseui-auth-container"></div>
      </DialogContent>
      <DialogActions>
        <Button
          color="primary"
          onClick={onContinue}
          data-testid="continue-as-anonymous-user"
        >
          Continue as an anonymous user
        </Button>
        <Button
          color="primary"
          onClick={onClose}
          data-testid="cloud-save-dialog-not-save"
        >
          Do not save
        </Button>
      </DialogActions>
    </Dialog>
  );
};
