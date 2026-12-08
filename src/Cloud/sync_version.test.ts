import firebase from "firebase/compat/app";
import "firebase/compat/firestore";
import { getApp } from "firebase/app";
import { Bytes, doc, getFirestore, Timestamp } from "firebase/firestore";
import { expect, test } from "vitest";
import { same_document } from "./sync_version";

test("a Firestore round trip preserves a save even if keys are reordered or undefined fields omitted", () => {
  const sent = {
    last_updated: 10,
    itemStore: { k: { text: "one", custom: { color: "red", border: undefined } } },
    drawOrder: ["k", "j"],
  };
  const received = {
    drawOrder: ["k", "j"],
    itemStore: { k: { custom: { color: "red" }, text: "one" } },
    last_updated: 10,
  };
  expect(same_document(sent, received)).toBe(true);
  expect(same_document(sent, { ...received, drawOrder: ["j", "k"] })).toBe(false);
  expect(same_document(sent, { ...received, itemStore: {} })).toBe(false);
});

test("0 and -0 are the same saved value", () => {
  // A position computed as -0 can come back as 0 from a read of the server,
  // while the listener still shows the -0 that was sent. Seen with the
  // emulator: the next save took the own version for another device's.
  const sent = { last_updated: 10, itemStore: { k: { position: [-0, 0] } } };
  const read = { last_updated: 10, itemStore: { k: { position: [0, 0] } } };
  expect(same_document(sent, read)).toBe(true);
  expect(same_document(sent, { ...read, itemStore: { k: { position: [1, 0] } } })).toBe(false);
});

test("Firestore timestamps and byte fields compare by their saved values", () => {
  const date = new Date(12345678);
  const sent = { last_updated: 10, custom: { date, bytes: Bytes.fromBase64String("AQI=") } };
  const stored = { date: Timestamp.fromDate(date), bytes: firebase.firestore.Blob.fromBase64String("AQI=") };
  expect(same_document(sent, { last_updated: 10, custom: stored })).toBe(true);
  expect(same_document(sent, { last_updated: 10, custom: { ...stored, date: Timestamp.fromMillis(5) } })).toBe(false);
  const changed = { ...stored, bytes: firebase.firestore.Blob.fromBase64String("AQM=") };
  expect(same_document(sent, { last_updated: 10, custom: changed })).toBe(false);
});

test("reference fields compare by database and path across the modular and compat SDKs", async () => {
  const app = firebase.initializeApp({ projectId: "demo-sync-version" }, "ref-equality");
  try {
    const db = getFirestore(getApp(app.name));
    const reference = doc(db, "ba/one");
    const converter = {
      toFirestore: () => ({}),
      fromFirestore: () => ({}),
    };
    const field = (ref: unknown) => ({ last_updated: 10, ref });
    const received = field(app.firestore().doc("ba/one"));
    expect(same_document(field(reference), received)).toBe(true);
    expect(same_document(field(reference.withConverter(converter)), received)).toBe(true);
    expect(same_document(field(doc(db, "ba/two")), received)).toBe(false);
    const other_db = getFirestore(getApp(app.name), "another-database");
    expect(same_document(field(doc(other_db, "ba/one")), received)).toBe(false);
  } finally {
    await app.delete();
  }
});
