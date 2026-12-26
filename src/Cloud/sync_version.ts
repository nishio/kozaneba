import firebase from "firebase/compat/app";
import "firebase/compat/firestore";
import { Bytes, DocumentReference, getFirestore, refEqual, Timestamp } from "firebase/firestore";
import type { DocData } from "./FirebaseShortTypename";

// Two devices can choose the same last_updated. Keep the actual document this
// tab adopted, and the documents it sent that the listener may still see.
type TSync = {
  base?: DocData;
  base_is_own: boolean;
  own: Set<DocData>;
  // Writes whose contents have not yet been confirmed on the server.
  pending: Set<DocData>;
};

const boards = new Map<string, TSync>();
let subscribed_ba = "";

const of_ba = (ba: string): TSync => {
  let s = boards.get(ba);
  if (s === undefined) {
    s = { base_is_own: false, own: new Set(), pending: new Set() };
    boards.set(ba, s);
  }
  return s;
};

export const subscribe_to_board_versions = (ba: string) => {
  subscribed_ba = ba;
  for (const [other_ba, s] of boards) {
    if (other_ba !== ba && s.pending.size === 0) boards.delete(other_ba);
  }
};

export const as_version = (x: unknown): number | undefined =>
  typeof x === "number" && Number.isFinite(x) ? x : undefined;

// Group members, positions and user-script data can still change in place.
// Copy the mutable Firestore values without stripping SDK scalar types (for
// example Timestamp and DocumentReference) of their prototypes.
const copy_value = (value: unknown): unknown => {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(copy_value);
  if (value instanceof Date) return new Date(value.getTime());
  if (value instanceof Uint8Array) return new Uint8Array(value);
  const proto = Object.getPrototypeOf(value);
  if (proto !== null && Object.getPrototypeOf(proto) !== null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, copy_value(entry)]));
};

export const snapshot_document = (doc: DocData): DocData => copy_value(doc) as DocData;

const is_document_reference = (value: unknown): boolean =>
  value instanceof DocumentReference || value instanceof firebase.firestore.DocumentReference;

const is_default_database = (ref: DocumentReference | firebase.firestore.DocumentReference) =>
  ref instanceof firebase.firestore.DocumentReference || ref.firestore === getFirestore(ref.firestore.app);

// Firestore maps have unordered keys. With ignoreUndefinedProperties enabled,
// undefined map entries are omitted and undefined array entries become null.
const same_value = (a: any, b: any): boolean => {
  if (Object.is(a, b)) return true;
  // 0 and -0: the listener can return the -0 this tab sent while a read
  // from the server returns 0 (positions are often computed as -0).
  if (typeof a === "number" && typeof b === "number") return a === b;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!same_value(a[i] ?? null, b[i] ?? null)) return false;
    }
    return true;
  }
  // Dates are returned as Timestamps, with microsecond precision.
  if (a instanceof Date) a = Timestamp.fromDate(a);
  if (b instanceof Date) b = Timestamp.fromDate(b);
  if (a instanceof Timestamp || b instanceof Timestamp) {
    return a instanceof Timestamp && b instanceof Timestamp && a.seconds === b.seconds &&
      Math.floor(a.nanoseconds / 1000) === Math.floor(b.nanoseconds / 1000);
  }
  // The compat SDK accepts modular Bytes and reads the same field as Blob.
  if (a instanceof Bytes || a instanceof firebase.firestore.Blob) a = a.toUint8Array();
  if (b instanceof Bytes || b instanceof firebase.firestore.Blob) b = b.toUint8Array();
  if (a instanceof Uint8Array || b instanceof Uint8Array) {
    return a instanceof Uint8Array && b instanceof Uint8Array && a.length === b.length &&
      a.every((byte, i) => byte === b[i]);
  }
  // A reference field stores a location. The compat wrapper and a local
  // data converter are not part of the reference Firestore reads back.
  if (is_document_reference(a) || is_document_reference(b)) {
    if (!is_document_reference(a) || !is_document_reference(b) || a.path !== b.path) return false;
    if (refEqual(a.withConverter(null), b.withConverter(null))) return true;
    // Compat and modular can have separate clients for the default database,
    // which refEqual distinguishes. A named database must stay distinct.
    return is_default_database(a) && is_default_database(b) &&
      a.firestore.app.options.projectId === b.firestore.app.options.projectId;
  }
  // Other Firestore values, including GeoPoint.
  const proto_a = Object.getPrototypeOf(a);
  const proto_b = Object.getPrototypeOf(b);
  if (typeof a.isEqual === "function") return proto_a === proto_b && a.isEqual(b);
  if (typeof b.isEqual === "function") return false;
  if (proto_a !== null && Object.getPrototypeOf(proto_a) !== null) return false;
  if (proto_b !== null && Object.getPrototypeOf(proto_b) !== null) return false;
  const keys = Object.keys(a).filter(k => a[k] !== undefined);
  return keys.length === Object.keys(b).filter(k => b[k] !== undefined).length &&
    keys.every(k => Object.prototype.hasOwnProperty.call(b, k) && same_value(a[k], b[k]));
};

export const same_document = (a: DocData, b: DocData): boolean =>
  a.last_updated === b.last_updated && same_value(a, b);

export const note_server_version = (ba: string, doc: DocData) => {
  const s = of_ba(ba);
  s.base = snapshot_document(doc);
  s.base_is_own = false;
  // Following another device can move the clock back. Earlier own writes
  // belong to the previous base, and cannot authorize later transactions.
  s.own.clear();
};

export const version_origin = (ba: string, doc: DocData): "base" | "own" | "other" => {
  const s = of_ba(ba);
  for (const sent of s.own) {
    if (same_document(sent, doc)) return "own";
  }
  if (s.base !== undefined && same_document(s.base, doc)) return s.base_is_own ? "own" : "base";
  return "other";
};

// Each save sends the whole board. Confirmation of a newer edit also
// settles earlier requests, even if their transaction callbacks run later.
const confirm_writes_through = (s: TSync, doc: DocData) => {
  for (const pending of s.pending) {
    if (pending.last_updated < doc.last_updated || same_document(pending, doc)) {
      s.pending.delete(pending);
    }
  }
};

export const note_own_snapshot = (ba: string, doc: DocData) => {
  const s = of_ba(ba);
  s.base = snapshot_document(doc);
  s.base_is_own = true;
  confirm_writes_through(s, doc);
  // Own commits advance last_updated, and one listener delivers in commit
  // order. Earlier own snapshots have been delivered or skipped by now.
  for (const sent of s.own) {
    if (sent.last_updated <= doc.last_updated) s.own.delete(sent);
  }
};

export const begin_write = (ba: string, doc: DocData) => {
  const s = of_ba(ba);
  s.own.add(doc);
  s.pending.add(doc);
};

export const is_write_pending = (ba: string, doc: DocData) =>
  boards.get(ba)?.pending.has(doc) === true;

// may_have_written: a transient error can arrive after the write reached the
// server (the SDK's own retries all failed after the first one committed).
// Keep the document as this tab's own, so its snapshot is not taken for
// another device's version and turned into a conflict.
export const end_write = (ba: string, doc: DocData, wrote: boolean, may_have_written = false) => {
  const s = boards.get(ba);
  if (!s) return false;
  const was_pending = s.pending.delete(doc);
  if (was_pending && wrote) confirm_writes_through(s, doc);
  if (!wrote && !may_have_written) s.own.delete(doc);
  if (s.pending.size === 0 && ba !== subscribed_ba) boards.delete(ba);
  return was_pending;
};
export const has_write_in_flight = (ba: string) => (boards.get(ba)?.pending.size ?? 0) > 0;

// for tests
export const reset_sync_version = () => {
  boards.clear();
  subscribed_ba = "";
};
