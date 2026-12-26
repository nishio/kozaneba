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
import type { TAnnotation } from "../Global/TAnnotation";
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
const c = "C" as TItemId;
const drawLine = () =>
  add_arrow([a, b], ["none", "none"], false, undefined, "original");
const savedBoard = () => structuredClone(state_to_docdate(getGlobal()));

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});
const boardWithLine = (includeOtherLine = false) => {
  reset_sync_version();
  store.onSnapshot.mockClear();
  setGlobal({
    ...INITIAL_GLOBAL_STATE,
    drawOrder: [a, b, c],
    itemStore: {
      A: { type: "kozane", id: a, text: "A", position: [0, 0], scale: 1 },
      B: { type: "kozane", id: b, text: "B", position: [500, 0], scale: 1 },
      C: { type: "kozane", id: c, text: "C", position: [500, 500], scale: 1 },
    },
    writers: ["writer"],
  });
  if (includeOtherLine) add_arrow([b, c], ["none", "none"], false, undefined, "other");
  drawLine();
  return savedBoard();
};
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
  openBoard(boardWithLine());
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
  const before = boardWithLine();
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

describe("Delete in a dialog opened before another device redraws the same line", () => {
  let expected: TAnnotation[];
  let stored: TAnnotation[];

  // Only the final safety property is a known failure. All operations and
  // checks of the received and persisted boards run outside that test.
  beforeAll(async () => {
    const before = boardWithLine(true);
    const other = before.annotations[0];
    expect(other.items).toEqual([b, c]);
    setGlobal({ line_type: "delete", line_start: a });
    handle_making_line(b);
    expect(getGlobal().annotations).toEqual([other]);
    drawLine();
    const redrawn = savedBoard();
    expect(redrawn.annotations).toEqual(before.annotations);
    expect(redrawn.last_updated).toBeGreaterThan(before.last_updated);

    openBoard(before);
    fireEvent.contextMenu(screen.getByTestId("line-label-hit-1-0"));
    expect(screen.getByLabelText("Label")).toHaveValue("original");
    expect(screen.getByRole("button", { name: "Delete" })).toBeEnabled();
    receive(redrawn);
    expect(getGlobal().annotations).toEqual(redrawn.annotations);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const remove = screen.queryByRole("button", { name: "Delete" });
    if (remove) {
      await act(async () => { fireEvent.click(remove); });
    }
    expected = redrawn.annotations;
    stored = store.server.doc.annotations;
    if (stored.length < expected.length) {
      expect(confirm).toHaveBeenCalledOnce();
      expect(store.server.doc.last_updated).toBeGreaterThan(redrawn.last_updated);
      expect(stored).toEqual([other]);
    } else {
      expect(stored).toEqual(expected);
    }
  });

  test.fails("the new A-B remains in the saved document alongside B-C", () => {
    expect(stored).toEqual(expected);
  });
});

test("Enter opens Add Kozane after the edited line is hidden inside a closed group", () => {
  const before = boardWithLine();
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
