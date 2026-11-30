import { Bytes, Timestamp } from "firebase/firestore";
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

test("Firestore timestamps and byte fields compare by their saved values", () => {
  const date = new Date(12345678);
  const sent = { last_updated: 10, custom: { date, bytes: new Uint8Array([1, 2]) } };
  const stored = { date: Timestamp.fromDate(date), bytes: Bytes.fromUint8Array(new Uint8Array([1, 2])) };
  expect(same_document(sent, { last_updated: 10, custom: stored })).toBe(true);
  expect(same_document(sent, { last_updated: 10, custom: { ...stored, date: Timestamp.fromMillis(5) } })).toBe(false);
});
