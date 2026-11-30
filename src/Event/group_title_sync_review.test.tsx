import { act, fireEvent, render, screen } from "@testing-library/react";
import { getGlobal, setGlobal } from "reactn";
import { vi } from "vitest";
import type { DocData } from "../Cloud/FirebaseShortTypename";
import { set_up_read_subscription } from "../Cloud/set_up_read_subscription";
import { state_to_docdate } from "../Cloud/state_to_docdate";
import { EditGroupTitleDialog } from "../Dialog/AddKozaneDialog/EditGroupTitleDialog";
import { INITIAL_GLOBAL_STATE } from "../Global/initializeGlobalState";
import { TItemId } from "../Global/TItemId";

type SnapshotListener = (snapshot: {
  data: () => DocData;
  metadata: { hasPendingWrites: boolean };
}) => void;

const onSnapshot = vi.hoisted(() =>
  vi.fn<(_listener: SnapshotListener) => () => void>().mockReturnValue(() => {})
);
vi.mock("../Cloud/init_firebase", () => ({
  auth: { onAuthStateChanged: vi.fn(), currentUser: null },
  db: { collection: () => ({ doc: () => ({ onSnapshot }) }) },
}));
vi.mock("firebaseui", () => ({ auth: { AuthUI: vi.fn() } }));
vi.mock("../App/hotKey", () => ({ finishButtons: {} }));
vi.mock("../Cloud/backup_store", () => ({ backup_if_enabled: () => {} }));
vi.mock("../utils/fit_to_contents", () => ({ fit_to_contents: () => ({}) }));

test.each([
  ["", ""],
  ["Notes\r\nfrom\rMonday", "Notes\nfrom\nMonday"],
])("saving an untouched title field (%j) keeps a group another device has just named", (original, displayed) => {
  const ba = "shared-board";
  const group = "group" as TItemId;
  setGlobal({ ...INITIAL_GLOBAL_STATE, cloud_ba: ba });
  const stop = set_up_read_subscription(ba);
  const receive = onSnapshot.mock.calls[0]![0];
  const sharedGroup = {
    id: group, type: "group", items: [], position: [0, 0], scale: 1, isOpen: true,
  };
  function receiveTitle(text: string, last_updated: number) {
    act(() => {
      receive({
        data: () => ({
          version: 3,
          drawOrder: [group],
          itemStore: { [group]: { ...sharedGroup, text } },
          annotations: [],
          last_updated,
        }),
        metadata: { hasPendingWrites: false },
      });
    });
  }

  try {
    // An older client can save an empty group by removing its last title.
    receiveTitle(original, 100);
    setGlobal({ clicked_target: group, dialog: "EditGroupTitle" });
    render(<EditGroupTitleDialog />);
    expect(screen.getByRole("textbox")).toHaveValue(displayed);
    receiveTitle("Reviewed on the other device", 200);
    expect(getGlobal().itemStore[group]?.text).toBe("Reviewed on the other device");
    expect(getGlobal().is_local_change).toBe(false);

    // The user has typed nothing, before or after the remote update.
    fireEvent.click(screen.getByRole("button", { name: "Save Change" }));
    expect(state_to_docdate(getGlobal()).itemStore[group]).toEqual(
      expect.objectContaining({ text: "Reviewed on the other device" })
    );
    expect(getGlobal().is_local_change).toBe(false);
    expect(getGlobal().last_updated).toBe(200);
  } finally {
    stop();
  }
});
