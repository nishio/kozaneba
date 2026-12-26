// Guard for the app side of 8d14d5b: add_urls treats a URL as a Scrapbox page
// (and asks the get_scrapbox_page function for it) only when its host is
// exactly scrapbox.io over https, not when the string merely starts with
// "https://scrapbox.io" (e.g. https://scrapbox.io.evil.example/...).
import { getGlobal, setGlobal } from "reactn";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { INITIAL_GLOBAL_STATE } from "../Global/initializeGlobalState";

vi.mock("../Cloud/init_firebase", () => ({
  db: {},
  auth: { currentUser: null, onAuthStateChanged: () => () => {} },
}));
vi.mock("firebaseui", () => ({
  auth: { AuthUI: class { start() {} reset() {} } },
}));

import { add_urls } from "./add_scrapbox_links";

const fetchMock = vi.fn(async (_url: string, _init?: unknown) => ({
  json: async () => ({ title: "t", lines: [{ text: "t" }], links: [], relatedPages: { links1hop: [], links2hop: [] } }),
}));

beforeEach(async () => {
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  await setGlobal({ ...INITIAL_GLOBAL_STATE, itemStore: {}, drawOrder: [] } as never);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const items = () =>
  Object.values(getGlobal().itemStore) as { type: string; url?: string; custom?: { url?: string } }[];

describe("add_urls: which URLs are Scrapbox pages", () => {
  test("a scrapbox.io page is fetched through get_scrapbox_page", async () => {
    add_urls(["https://scrapbox.io/nishio/Kozaneba"]);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(JSON.parse(String((fetchMock.mock.calls[0]![1] as { body: string }).body))).toEqual({
      url: "https://scrapbox.io/nishio/Kozaneba",
    });
  });

  test.each([
    "https://scrapbox.io.evil.example/p/t",
    "https://scrapbox.io@evil.example/p/t",
    "https://evilscrapbox.io/p/t",
    "http://scrapbox.io/p/t",
  ])("%s is an external kozane, not a Scrapbox page", async (url) => {
    add_urls([url]);
    await vi.waitFor(() => expect(items().some((x) => x.type === "group")).toBe(true));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(items().filter((x) => x.type === "scrapbox")).toEqual([]);
    expect(items().some((x) => x.type === "kozane" && x.custom?.url === url)).toBe(true);
  });
});
