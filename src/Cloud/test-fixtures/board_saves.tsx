import { act, cleanup, render } from "@testing-library/react";
import { getGlobal, setGlobal } from "reactn";
import { afterEach, beforeEach, expect, vi } from "vitest";
import { LocalChangeWatcher } from "../../App/LocalChangeWatcher";
import { StatusBar } from "../../App/StatusBar";
import { INITIAL_GLOBAL_STATE } from "../../Global/initializeGlobalState";
import { make_copy } from "../../utils/make_copy";
import { mark_local_changed } from "../../utils/mark_local_changed";
import type { DocData } from "../FirebaseShortTypename";
import type { TUser } from "../init_firebase";
import { SAVE_RETRY } from "../save";
import { set_up_read_subscription, stop_current_subscription } from "../set_up_read_subscription";
import { reset_sync_version } from "../sync_version";

// Keep the real watcher, transaction body, subscription, timer and Make Copy.
// The test files mock init_firebase with ./fake_board_firestore (see
// BOARD_SAVES_MOCKS below); this module only drives it.
import * as firestore from "./fake_board_firestore";

export const { documents, attempts } = firestore;

export const deliver = (ba: string, data: DocData, pending = false) => {
  const listener = firestore.listeners.get(ba);
  if (!listener) throw new Error("No listener for " + ba);
  listener({ data: () => data, metadata: { hasPendingWrites: pending } });
};

export const hold_next_save = (ba: string) => {
  let release!: () => void;
  let reject!: (e: { code: string }) => void;
  firestore.gates.set(ba, new Promise<void>((resolve, rejectPromise) => {
    release = resolve;
    reject = rejectPromise;
  }));
  return { release, fail: () => reject({ code: "unavailable" }) };
};

export const hold_next_commit = (ba: string) => {
  let release!: () => void;
  firestore.commit_gates.set(ba, new Promise<void>((resolve) => { release = resolve; }));
  return { release };
};

export const edit_title = async (title: string) => {
  await act(async () => {
    setGlobal({ title });
    mark_local_changed();
  });
  expect(getGlobal().is_local_change).toBe(false); // the watcher handed it to save()
};

export const open_copy = async () => {
  await act(async () => { make_copy(); });
  expect(getGlobal().cloud_ba).toBe("B");
  await act(async () => { deliver("B", documents.get("B")!); });
};

export const fire_retries = async () => {
  await act(async () => { await vi.advanceTimersByTimeAsync(SAVE_RETRY.max_ms); });
};

export const open_board_before_each_test = () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    reset_sync_version();
    documents.clear();
    firestore.gates.clear();
    firestore.commit_gates.clear();
    attempts.length = 0;
    const original = {
      version: 3, title: "Original", itemStore: {}, drawOrder: [], annotations: [],
      writers: ["me"], anyone_writable: false, scrapbox: "", last_updated: 10,
    };
    documents.set("A", original);
    await setGlobal({
      ...INITIAL_GLOBAL_STATE, ...original, cloud_ba: "A",
      user: { uid: "me", displayName: "me", photoURL: null } as TUser,
    });
    set_up_read_subscription("A");
    deliver("A", original);
    render(<><LocalChangeWatcher /><StatusBar /></>);
  });
  afterEach(async () => {
    cleanup();
    stop_current_subscription();
    await setGlobal({ cloud_ba: "" });
    // Clear a retry left by a failed assertion without starting a new save.
    window.dispatchEvent(new Event("online"));
    vi.clearAllTimers();
    vi.useRealTimers();
  });
};
