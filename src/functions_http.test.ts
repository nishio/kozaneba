// @vitest-environment node
// Tests for the Cloud Functions in functions/src/index.ts.
// - 8d14d5b: get_scrapbox_page fetches only https://scrapbox.io/api/pages/...
//   (it used to fetch whatever URL the request named: SSRF), and the open
//   proxy function stopped forwarding requests.
// - e18904f: the proxy function is gone (so a deploy deletes it), and
//   create_ba answers 400 to a body that is not a JSON object.
//
// Each handler runs in a real Express app (see functions_test_harness.ts) and
// is called in every way in the CALLS table (method, Content-Type, body size,
// headers, query string, query parser), so a check that holds only for some
// ways of calling fails here. Only firebase-functions, firebase-admin and the
// fetch the function makes are replaced: nothing goes to the network.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import {
  CALLS,
  describe_call,
  FIREBASE_FUNCTIONS_FAKE,
  load_functions,
  serve_calls,
  type Call,
} from "./functions_test_harness";

const firestore = vi.hoisted(() => ({ add: vi.fn(async (_doc: unknown) => ({ id: "new-ba-id" })) }));

let exported: string[];
let scrapbox: Awaited<ReturnType<typeof serve_calls>>;
let create_ba: Awaited<ReturnType<typeof serve_calls>>;
beforeAll(async () => {
  const mod = await load_functions({
    "firebase-functions/v1": FIREBASE_FUNCTIONS_FAKE,
    "firebase-admin/app": () => ({ initializeApp: () => ({}) }),
    "firebase-admin/firestore": () => ({
      getFirestore: () => ({ collection: () => ({ add: firestore.add }) }),
    }),
  });
  exported = Object.keys(mod);
  scrapbox = await serve_calls(mod.get_scrapbox_page!);
  create_ba = await serve_calls(mod.create_ba!);
});
afterAll(async () => {
  await scrapbox.close();
  await create_ba.close();
});

const fetchMock = vi.fn(async (_url: string) => ({ text: async () => '{"title":"ok"}' }));
beforeEach(() => {
  fetchMock.mockClear();
  firestore.add.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});
const fetched = () => fetchMock.mock.calls.map(([u]) => String(u));

const PAGE = "https://scrapbox.io/nishio/Kozaneba";
const REFUSED = [
  "http://169.254.169.254/latest/meta-data/",
  "http://localhost:8080/admin",
  "https://evil.example/scrapbox.io/a/b",
  "https://scrapbox.io.evil.example/a/b",
  "https://evilscrapbox.io/a/b",
  "https://api.scrapbox.io/a/b",
  "https://user@evil.example/scrapbox.io/a",
  "http://scrapbox.io/a/b",
  "file:///etc/passwd",
  "https://scrapbox.io/only-project",
];
// A URL the request may also carry in its query string.
const QUERY = `url=${encodeURIComponent("http://169.254.169.254/latest/meta-data/")}`;
const takes_body = (c: Call) => c.method === "POST" && c.size !== "empty";

describe("get_scrapbox_page (8d14d5b), called in every way of the CALLS table", () => {
  test.each(CALLS.map((c, i) => [i, describe_call(c), c] as const))(
    "#%i %s: fetches only under https://scrapbox.io/api/pages/",
    async (_i, _name, call) => {
      for (const url of REFUSED) {
        const res = await scrapbox.send(call, { url }, QUERY);
        expect(fetched(), `${url} was fetched`).toEqual([]);
        expect(res.status).toBe(call.method === "OPTIONS" ? 204 : call.method === "POST" ? 400 : 405);
      }
      const res = await scrapbox.send(call, { url: PAGE }, QUERY);
      if (takes_body(call)) {
        expect(fetched()).toEqual(["https://scrapbox.io/api/pages/nishio/Kozaneba"]);
        expect(res.status).toBe(200);
        expect(res.body).toBe('{"title":"ok"}');
      } else {
        expect(fetched()).toEqual([]);
      }
    }
  );

  test("whatever it fetches is under https://scrapbox.io/api/pages/", async () => {
    for (const url of [
      "https://scrapbox.io/a/..%2F..%2Fx",
      "https://scrapbox.io/a/b?x=https://evil.example/",
      "https://scrapbox.io/a/b#https://evil.example/",
      "https://scrapbox.io/a/%2e%2e/%2e%2e/x",
    ]) {
      for (const call of CALLS) await scrapbox.send(call, { url }, QUERY);
    }
    expect(fetched().length).toBeGreaterThan(0);
    for (const u of fetched()) {
      expect(new URL(u).origin).toBe("https://scrapbox.io");
      expect(new URL(u).pathname.startsWith("/api/pages/")).toBe(true);
    }
  });

  test("each part of the page path stays one encoded segment", async () => {
    const call = CALLS.find(takes_body)!;
    await scrapbox.send(call, { url: "https://scrapbox.io/nishio/a:b;c=d@e" }, QUERY);
    expect(fetched()).toEqual(["https://scrapbox.io/api/pages/nishio/a%3Ab%3Bc%3Dd%40e"]);
  });
});

describe("the proxy function (8d14d5b, e18904f)", () => {
  test("is not exported, so it is not deployed", () => {
    expect(exported).not.toContain("proxy");
  });
});

describe("create_ba (e18904f), called in every way of the CALLS table", () => {
  // A form body is always parsed into an object, so it has no "not an object" case.
  const not_form = CALLS.filter((c) => c.content_type !== "form" && c.size !== "empty");
  test.each(not_form.map((c, i) => [i, describe_call(c), c] as const))(
    "#%i %s: answers 400 to a body that is not a JSON object, without writing",
    async (_i, _name, call) => {
      for (const body of ["not json", "[1,2]", "null", '"a string"', "3"]) {
        const res = await create_ba.send(call, body, "");
        expect(res.status, body).toBe(400);
      }
      expect(firestore.add).not.toHaveBeenCalled();
    }
  );

  test.each(CALLS.map((c, i) => [i, describe_call(c), c] as const))(
    "#%i %s: still creates a ba from a JSON object",
    async (_i, _name, call) => {
      const res = await create_ba.send(call, { itemStore: {}, drawOrder: [] }, "x=1");
      if (call.size === "empty") {
        // No body: Express 5 leaves req.body undefined (400), Express 4 makes
        // it {} (an empty object, so a ba).
        expect([200, 400]).toContain(res.status);
        expect(firestore.add).toHaveBeenCalledTimes(res.status === 200 ? 1 : 0);
      } else {
        expect(res.status).toBe(200);
        expect(JSON.parse(res.body)).toEqual({ cloud_ba: "new-ba-id" });
        expect(firestore.add).toHaveBeenCalledTimes(1);
      }
    }
  );
});
