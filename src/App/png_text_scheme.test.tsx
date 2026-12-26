// Guard for 5f56a25: text ending in ".png" becomes a gyazo (image) item only
// when it is an http(s) URL, both when pasted (onPaste) and when added as
// lines in the AddKozane dialog (create_squared_group). Otherwise a
// "javascript:...//x.png" string would be stored as the url of an image item
// in a ba that others open.
import { getGlobal, setGlobal } from "reactn";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { INITIAL_GLOBAL_STATE } from "../Global/initializeGlobalState";

vi.mock("../Cloud/init_firebase", () => ({
  db: {},
  auth: { currentUser: null, onAuthStateChanged: () => () => {} },
}));
vi.mock("firebaseui", () => ({
  auth: { AuthUI: class { start() {} reset() {} } },
}));

import { onPaste } from "./onPaste";
import { create_squared_group } from "../dimension/create_squared_group";

const BAD = "javascript:alert(document.domain)//x.png";
const GOOD = "https://i.gyazo.com/abc.png";

const items = () => Object.values(getGlobal().itemStore) as { type: string; url?: string }[];

const paste = async (text: string) => {
  Object.defineProperty(navigator, "clipboard", {
    value: { readText: () => Promise.resolve(text) },
    configurable: true,
  });
  onPaste({} as React.ClipboardEvent);
  await new Promise((r) => setTimeout(r, 0));
};

beforeEach(async () => {
  await setGlobal({ ...INITIAL_GLOBAL_STATE, itemStore: {}, drawOrder: [] } as never);
});

describe("pasting text that ends in .png", () => {
  test("an http(s) .png becomes a gyazo item", async () => {
    await paste(GOOD);
    expect(items()).toEqual([expect.objectContaining({ type: "gyazo", url: GOOD })]);
  });

  test.each([
    "data:text/html,<script>alert(1)</script>//x.png",
    "vbscript:msgbox(1)//x.png",
  ])("%s (not http(s), not javascript:) does not become a gyazo item", async (text) => {
    await paste(text);
    expect(items().filter((x) => x.type === "gyazo")).toEqual([]);
  });

  test("a javascript: .png does not become a gyazo item", async () => {
    await paste(BAD);
    expect(items().filter((x) => x.type === "gyazo")).toEqual([]);
    expect(items().some((x) => x.url === BAD)).toBe(false);
    // it goes to the AddKozane dialog as plain text instead
    expect(getGlobal().dialog).toBe("AddKozane");
    expect(getGlobal().add_kozane_text).toBe(BAD);
  });
});

describe("create_squared_group (lines of the AddKozane dialog)", () => {
  test("an http(s) .png line becomes a gyazo item", () => {
    create_squared_group([GOOD]);
    expect(items()).toEqual([expect.objectContaining({ type: "gyazo", url: GOOD })]);
  });

  test("a data: .png line becomes a plain kozane", () => {
    create_squared_group(["data:text/html,<script>alert(1)</script>//x.png"]);
    expect(items().map((x) => x.type)).toEqual(["kozane"]);
  });

  test("a javascript: .png line becomes a plain kozane", () => {
    create_squared_group([BAD, "hello"]);
    expect(items().filter((x) => x.type === "gyazo")).toEqual([]);
    expect(items().some((x) => x.url === BAD)).toBe(false);
    expect(items().map((x) => x.type)).toEqual(["kozane", "kozane"]);
  });
});
