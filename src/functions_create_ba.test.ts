// @vitest-environment node
// create_ba (functions/src/index.ts) is an HTTP function anyone can call
// without signing in, and it writes with the Admin SDK, which firestore.rules
// does not check. So the caller must not choose writers: the rules refuse a
// client's create listing someone else, and a uid put in writers shows the ba
// in that user's "Ba which you can write" list, which they cannot undo
// (writers never shrinks).
//
// The handler runs in a real Express app (see functions_test_harness.ts) and
// is called in every way in the CALLS table (method, Content-Type, body size,
// headers, query string, query parser), so a fix that holds only for some
// ways of calling fails here. Only firebase-functions and firebase-admin are
// replaced.
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { CALLS, describe_call, FIREBASE_FUNCTIONS_FAKE, load_functions, serve_calls } from "./functions_test_harness";

const firestore = vi.hoisted(() => ({ add: vi.fn(async (_doc: unknown) => ({ id: "new-ba-id" })) }));

let create_ba: Awaited<ReturnType<typeof serve_calls>>;
beforeAll(async () => {
  const mod = await load_functions({
    "firebase-functions/v1": FIREBASE_FUNCTIONS_FAKE,
    "firebase-admin/app": () => ({ initializeApp: () => ({}) }),
    "firebase-admin/firestore": () => ({
      getFirestore: () => ({ collection: () => ({ add: firestore.add }) }),
    }),
  });
  create_ba = await serve_calls(mod.create_ba!);
});
afterAll(async () => {
  await create_ba.close();
});
beforeEach(() => {
  firestore.add.mockClear();
});

// What browser_extension/kintone_tampermonkey.js sends.
const extension_body = {
  itemStore: {
    "1": { type: "kozane", text: "a", position: [0, 0], id: "1", scale: 1, custom: { url: "https://x.cybozu.com/k/1/show#record=1" } },
  },
  drawOrder: ["1"],
  last_updated: 1,
};

// Firebase Auth uids are 28 characters.
const VICTIM = "Vb3kQ9xZr2TmL8sWp4nYc6HdJ1aE";
const ATTACKER = "Qm7Rt2Lx9Kp4Wz6Nc1Vb8Hs3Jd5F";
const WRITERS_IN_QUERY = `writers=${VICTIM}&writers[]=${ATTACKER}&writers[0]=${VICTIM}`;

const BODIES: Record<string, unknown>[] = [
  { writers: ["attacker", "victim"] },
  { writers: [VICTIM] },
  { writers: [ATTACKER, VICTIM] },
  { writers: [ATTACKER, VICTIM], anyone_writable: false },
  { writers: [VICTIM], anyone_writable: true, title: "t" },
  { writers: [VICTIM], uid: VICTIM },
  { writers: VICTIM },
];

const ROWS = CALLS.map((c, i) => [i, describe_call(c), c] as const);

describe("create_ba, called in every way of the CALLS table", () => {
  test.each(ROWS)("#%i %s: stores no writers from the request", async (_i, _name, call) => {
    for (const fields of BODIES) {
      firestore.add.mockClear();
      const res = await create_ba.send(call, { ...extension_body, ...fields }, WRITERS_IN_QUERY);
      if (call.size === "empty") {
        // No body: Express 5 leaves req.body undefined (400), Express 4 makes
        // it {} (a ba with the defaults). Either way no writers from the query.
        if (res.status !== 200) {
          expect(firestore.add).not.toHaveBeenCalled();
          continue;
        }
      } else {
        expect(res.status, JSON.stringify(fields)).toBe(200);
      }
      expect(firestore.add).toHaveBeenCalledTimes(1);
      const doc = firestore.add.mock.calls[0]![0] as Record<string, unknown>;
      expect(doc.writers, JSON.stringify(fields)).toEqual([]);
      expect(JSON.stringify(doc)).not.toContain(VICTIM);
    }
  });

  test.each(ROWS)("#%i %s: makes an ownerless, anyone_writable ba from the extension's body", async (_i, _name, call) => {
    const res = await create_ba.send(call, extension_body, WRITERS_IN_QUERY);
    if (call.size === "empty") {
      // see above: 400 with Express 5, a ba with the defaults with Express 4
      if (res.status === 200) expect(firestore.add.mock.calls[0]![0]).toMatchObject({ writers: [] });
      return;
    }
    expect(res.status).toBe(200);
    const doc = firestore.add.mock.calls[0]![0] as Record<string, unknown>;
    expect(doc).toMatchObject({ version: 3, anyone_writable: true, title: "", writers: [], annotations: [] });
    if (call.content_type !== "form") {
      // a form turns numbers into strings; the other encodings keep the body as sent
      expect(doc).toEqual({
        version: 3,
        itemStore: extension_body.itemStore,
        drawOrder: ["1"],
        last_updated: 1,
        anyone_writable: true,
        title: "",
        writers: [],
        annotations: [],
      });
    }
  });
});
