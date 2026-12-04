// @vitest-environment node
// get_scrapbox_page (functions/src/index.ts) returns a Scrapbox page, which is
// written by whoever owns it. Express serves a string passed to res.send as
// text/html, so a <script> in the page ran on the function's origin when
// another site's <form> posted to it (a urlencoded body also reaches the
// function). The page is answered as application/json instead; the app reads
// it with .json(), so nothing changes for the app.
//
// The handler runs in a real Express app (see functions_test_harness.ts) and
// is called in every way in the CALLS table (method, Content-Type, body size,
// Accept / Origin / Sec-Fetch-Dest / User-Agent as a browser or as a script,
// query string, query parser), with pages of several kinds, so the
// Content-Type checked is the one Express actually sends, for every way of
// calling. Only firebase-functions, firebase-admin and the fetch the function
// makes are replaced.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { CALLS, describe_call, FIREBASE_FUNCTIONS_FAKE, load_functions, serve_calls } from "./functions_test_harness";

let scrapbox: Awaited<ReturnType<typeof serve_calls>>;
beforeAll(async () => {
  const mod = await load_functions({
    "firebase-functions/v1": FIREBASE_FUNCTIONS_FAKE,
    "firebase-admin/app": () => ({ initializeApp: () => ({}) }),
    "firebase-admin/firestore": () => ({ getFirestore: () => ({}) }),
  });
  scrapbox = await serve_calls(mod.get_scrapbox_page!);
});
afterAll(async () => {
  await scrapbox.close();
});

const page_json = (pad: string) =>
  JSON.stringify({
    title: "page",
    lines: [{ text: "page" }, { text: "<script>document.title='SCRIPT-RAN'</script>" }, { text: pad }],
    descriptions: ["<img src=x onerror=alert(document.domain)>"],
    relatedPages: { links1hop: [], links2hop: [] },
  });
// Pages of the kinds the function may get back: small, large (the owner can
// make a page as long as they like), and not JSON at all (an error page).
const PAGES: Record<string, string> = {
  small: page_json(""),
  large: page_json("x".repeat(60000)),
  "not JSON": "<html><script>document.title='SCRIPT-RAN'</script></html>",
};
let page = PAGES.small!;
const fetchMock = vi.fn(async (_url: string) => ({ text: async () => page }));
beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const PAGE_URL = "https://scrapbox.io/some-project/page";
const QUERY = `url=${encodeURIComponent(PAGE_URL)}`;

describe("get_scrapbox_page never answers HTML, however it is called", () => {
  test.each(CALLS.map((c, i) => [i, describe_call(c), c] as const))("#%i %s", async (_i, _name, call) => {
    for (const [kind, body] of Object.entries(PAGES)) {
      page = body;
      const res = await scrapbox.send(call, { url: PAGE_URL }, QUERY);
      expect(res.type, `${kind} page`).not.toMatch(/html/i);
      if (call.method === "POST" && call.size !== "empty") {
        expect(res.status, `${kind} page`).toBe(200);
        expect(res.type, `${kind} page`).toMatch(/^application\/json/);
        expect(res.body, `${kind} page`).toBe(body);
      }
    }
  });

  test("a URL outside scrapbox.io is still refused without fetching", async () => {
    const call = CALLS.find((c) => c.method === "POST" && c.size !== "empty")!;
    const res = await scrapbox.send(call, { url: "https://example.com/a/b" }, "");
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
