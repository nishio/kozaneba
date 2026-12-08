import { getGlobal, setGlobal, useGlobal } from "reactn";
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
import { make_copy } from "../utils/make_copy";
import { initial_save } from "../Cloud/initial_save";
import { useEffect } from "react";
import { GoogleAuthProvider } from "../Cloud/init_firebase";
import { dev_log } from "../utils/dev";

const close_cloud_save = () => {
  setGlobal({ menu: "", dialog: "", cloud_save_request: null });
};

const finish_sign_in = () => {
  const { dialog, cloud_ba, cloud_save_request } = getGlobal();
  if (dialog !== "CloudSave") return;
  close_cloud_save();
  if (cloud_save_request && cloud_save_request.ba !== cloud_ba) return;
  const action = cloud_save_request?.action ?? (cloud_ba === "" ? "create" : "resume");
  if (action === "create") initial_save();
  if (action === "copy") make_copy();
  // LocalChangeWatcher resumes an edit on the existing board once auth updates.
};

export const CloudSaveDialog = () => {
  const [dialog] = useGlobal("dialog");
  const open = dialog === "CloudSave";
  useEffect(() => {
    dev_log("CloudSaveDialog open:", open);
  }, [open]);

  const onContinue = () => {
    signInAsAnonymousUser().then(finish_sign_in);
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
          finish_sign_in();
          return false; // mean: no redirect
        },
      },
    });
  }, [open]);

  return (
    <Dialog
      open={open}
      onClose={close_cloud_save}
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
          onClick={close_cloud_save}
          data-testid="cloud-save-dialog-not-save"
        >
          Do not save
        </Button>
      </DialogActions>
    </Dialog>
  );
};
