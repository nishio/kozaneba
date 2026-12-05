// Guard for b465c46 (U1): read_doc treats a ba doc as untrusted input. A doc
// also comes from the local backup and the local draft (JSON.parse), where an
// itemStore key "__proto__" is an own key. Assigning it would replace the
// prototype of the loaded itemStore, so every lookup like itemStore[id] on a
// missing id would find the planted item.
import { describe, expect, test, vi } from "vitest";

vi.mock("./init_firebase", () => ({
  db: {},
  auth: { currentUser: null, onAuthStateChanged: () => () => {} },
}));
vi.mock("firebaseui", () => ({
  auth: { AuthUI: class { start() {} reset() {} } },
}));

import { read_doc } from "./FirestoreIO";

const kozane = (id: string, text: string) => ({
  id,
  type: "kozane",
  text,
  position: [0, 0],
  scale: 1,
});

describe("read_doc: an itemStore key named __proto__", () => {
  const doc = JSON.parse(
    JSON.stringify({
      version: 3,
      last_updated: 1,
      drawOrder: ["k1"],
      itemStore: { k1: kozane("k1", "ok") },
    }).replace(
      '"itemStore":{',
      `"itemStore":{"__proto__":${JSON.stringify(kozane("planted", "planted text"))},`
    )
  );

  test("the doc used here really has __proto__ as an own key", () => {
    expect(Object.keys(doc.itemStore)).toContain("__proto__");
  });

  test("does not change the prototype of the loaded itemStore", () => {
    const { state } = read_doc(doc);
    const itemStore = state.itemStore as unknown as Record<string, unknown>;
    expect(Object.getPrototypeOf(itemStore)).toBe(Object.prototype);
    expect(itemStore["missing-id"]).toBeUndefined();
    expect((itemStore as { text?: unknown }).text).toBeUndefined();
    expect(Object.keys(itemStore)).toEqual(["k1"]);
  });
});
