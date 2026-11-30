import { act, fireEvent, render, screen } from "@testing-library/react";
import { getGlobal, setGlobal } from "reactn";
import { vi } from "vitest";
import { add_arrow } from "../API/add_arrow";
import { KeyboardShortcut } from "../App/KeyboardShortcut";
import { LocalChangeWatcher } from "../App/LocalChangeWatcher";
import { AnnotationLayer } from "../Canvas/Annotation/AnnotationLayer";
import type { DocData } from "../Cloud/FirebaseShortTypename";
import { auth } from "../Cloud/init_firebase";
import {
  set_up_read_subscription,
  stop_current_subscription,
} from "../Cloud/set_up_read_subscription";
import { state_to_docdate } from "../Cloud/state_to_docdate";
import { reset_sync_version } from "../Cloud/sync_version";
import { handle_making_line } from "../Event/handle_making_line";
import { INITIAL_GLOBAL_STATE } from "../Global/initializeGlobalState";
import { TItemId } from "../Global/TItemId";
import { closeGroup } from "../Group/closeGroup";
import { make_items_into_new_group } from "../utils/make_items_into_new_group";
import { mark_local_changed } from "../utils/mark_local_changed";
import { EditAnnotationDialog } from "./EditAnnotationDialog";

// One shared document. The tests deliver complete snapshots and observe the
// document written by save() after its version check. No overlapping transactions.
type Snapshot = { data: () => DocData; metadata: { hasPendingWrites: boolean } };
const store = vi.hoisted(() => {
  const server = { doc: {} as DocData };
  const onSnapshot = vi
    .fn<(cb: (snapshot: Snapshot) => void) => () => void>()
    .mockReturnValue(() => {});
  type Transaction = {
    get: () => Promise<{ exists: boolean; data: () => DocData }>;
    set: (ref: unknown, doc: DocData) => void;
  };
  const db = {
    collection: () => ({ doc: () => ({ onSnapshot }) }),
    runTransaction: async (update: (tx: Transaction) => Promise<void>) => {
      let write: DocData | undefined;
      await update({
        get: async () => ({
          exists: true,
          data: () => structuredClone(server.doc),
        }),
        set: (_ref, doc) => {
          write = structuredClone(doc);
        },
      });
      if (write) server.doc = write;
    },
  };
  return { server, db, onSnapshot };
});
vi.mock("../Cloud/init_firebase", () => ({
  auth: { currentUser: { uid: "writer" }, onAuthStateChanged: vi.fn() },
  db: store.db,
}));
vi.mock("firebaseui", () => ({ auth: { AuthUI: vi.fn() } }));
vi.mock("../Cloud/backup_store", () => ({
  add_backup: vi.fn(),
  backup_if_enabled: vi.fn(),
}));
vi.mock("../utils/fit_to_contents", () => ({ fit_to_contents: () => ({}) }));

const a = "A" as TItemId;
const b = "B" as TItemId;
const drawLine = () =>
  add_arrow([a, b], ["none", "none"], false, undefined, "original");
const savedBoard = () => structuredClone(state_to_docdate(getGlobal()));

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});
beforeEach(() => {
  reset_sync_version();
  store.onSnapshot.mockClear();
  setGlobal({
    ...INITIAL_GLOBAL_STATE,
    drawOrder: [a, b],
    itemStore: {
      A: { type: "kozane", id: a, text: "A", position: [0, 0], scale: 1 },
      B: { type: "kozane", id: b, text: "B", position: [500, 0], scale: 1 },
    },
    writers: ["writer"],
  });
  drawLine();
});
afterEach(() => {
  stop_current_subscription();
  vi.restoreAllMocks();
});

const receive = (doc: DocData) => {
  store.server.doc = structuredClone(doc);
  const [listener] = store.onSnapshot.mock.calls[0]!;
  act(() => listener({
    data: () => structuredClone(doc),
    metadata: { hasPendingWrites: false },
  }));
  expect(getGlobal().last_updated).toBe(doc.last_updated);
};

const openBoard = (doc: DocData) => {
  setGlobal({ ...INITIAL_GLOBAL_STATE, cloud_ba: "shared", user: auth.currentUser });
  render(
    <>
      <AnnotationLayer />
      <EditAnnotationDialog />
      <KeyboardShortcut />
      <LocalChangeWatcher />
      <button>Leave the label field</button>
    </>
  );
  set_up_read_subscription("shared");
  receive(doc);
};

const editInline = () => {
  fireEvent.doubleClick(screen.getByTestId("line-label-hit-0-0"));
  const editor = screen.getByRole("textbox");
  expect(editor).toHaveValue("original");
  expect(editor).toHaveFocus();
  return editor;
};

test("confirming a typed label saves it and returns Enter to the canvas", async () => {
  openBoard(savedBoard());
  const editor = editInline();
  fireEvent.change(editor, { target: { value: "typed here" } });
  await act(async () => {
    fireEvent.keyDown(editor, { key: "Enter", code: "Enter" });
  });
  expect(store.server.doc.annotations[0].label).toBe("typed here");
  fireEvent.keyDown(document, { key: "Enter", code: "Enter" });
  expect(getGlobal().dialog).toBe("AddKozane");
});

test("leaving an untouched inline editor preserves the label saved by another device", async () => {
  const before = savedBoard();
  const renamed = structuredClone(before);
  renamed.annotations[0].label = "from the other device";
  renamed.last_updated++;
  openBoard(before);
  editInline();
  receive(renamed);
  expect(getGlobal().annotations[0]?.label).toBe("from the other device");

  // Focusing a different control blurs the editor without typing anything.
  const otherControl = screen.getByRole("button", { name: "Leave the label field" });
  await act(async () => otherControl.focus());
  expect(store.server.doc.annotations[0].label).toBe("from the other device");
});

test("the old dialog cannot delete a line that was redrawn between the same items", async () => {
  const before = savedBoard();
  setGlobal({ line_type: "delete", line_start: a });
  handle_making_line(b);
  expect(getGlobal().annotations).toHaveLength(0);
  drawLine();
  const redrawn = savedBoard();

  openBoard(before);
  fireEvent.contextMenu(screen.getByTestId("line-label-hit-0-0"));
  expect(screen.getByLabelText("Label")).toHaveValue("original");
  receive(redrawn);
  vi.spyOn(window, "confirm").mockReturnValue(true);
  const remove = screen.queryByRole("button", { name: "Delete" });
  if (remove) {
    await act(async () => {
      fireEvent.click(remove);
    });
  }
  expect(store.server.doc.annotations).toEqual(redrawn.annotations);
});

test("Enter opens Add Kozane after the edited line is hidden inside a closed group", () => {
  const before = savedBoard();
  const group = make_items_into_new_group([a, b], {});
  mark_local_changed();
  const grouped = savedBoard();
  closeGroup(group);
  mark_local_changed();
  const closed = savedBoard();

  openBoard(before);
  editInline();
  receive(grouped);
  receive(closed);
  expect(screen.queryByRole("textbox")).toBeNull();
  fireEvent.keyDown(document, { key: "Enter", code: "Enter" });
  expect(getGlobal().dialog).toBe("AddKozane");
});
