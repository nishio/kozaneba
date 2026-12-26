import { beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { setGlobal } from "reactn";
import { INITIAL_GLOBAL_STATE } from "./Global/initializeGlobalState";

// The usual way into a ba is opening its shared URL (#edit=<id> / #view=<id>),
// so the id is in location.href before Sentry starts. From that state this
// sends every kind of thing that leaves for Sentry, as a table: the pageload
// span, message events at every level, an exception, and, for each move in
// a table of moves (into and out of URLs with and without a hash, forward
// and back), the navigation span and breadcrumb. No id may appear anywhere in
// what is sent. initSentry.test.ts starts Sentry without a hash.
// Same set-up as initSentry.test.ts: only the transport and
// showReportDialog are replaced, the rest is the real SDK.
const sent = vi.hoisted(() => ({ envelopes: [] as unknown[] }));
const showReportDialog = vi.hoisted(() => vi.fn());

vi.mock("@sentry/react", async (importOriginal) => {
  const real = await importOriginal<typeof import("@sentry/react")>();
  const fakeTransport = () => ({
    send: async (envelope: unknown) => {
      sent.envelopes.push(envelope);
      return {};
    },
    flush: async () => true,
  });
  return {
    ...real,
    init: (options: Parameters<typeof real.init>[0]) =>
      real.init({ ...options, transport: fakeTransport } as Parameters<typeof real.init>[0]),
    showReportDialog,
  };
});

import { initSentry, Sentry } from "./initSentry";

// Every id used below; none of them may be sent.
const IDS = ["opened-ba-id-at-load", "pushed-ba-id", "hash-changed-ba-id", "record-value-id"];
const sentText = () => JSON.stringify(sent.envelopes);
const expect_no_ids = () => {
  const text = sentText();
  for (const id of IDS) expect(text, `${id} was sent`).not.toContain(id);
  return text;
};
// The pageload and navigation spans end after the SDK's idle timeout (1s).
const span_sent = (op: string) =>
  vi.waitFor(
    async () => {
      await Sentry.flush(500);
      expect(sentText()).toContain(`"sentry.op":{"value":"${op}"`);
    },
    { timeout: 5000, interval: 200 }
  );

describe("initSentry, started on a shared ba's URL", () => {
  beforeAll(() => {
    window.location.hash = `edit=${IDS[0]}`;
    setGlobal({ ...INITIAL_GLOBAL_STATE } as never);
    initSentry();
  });
  beforeEach(() => {
    sent.envelopes.length = 0;
    showReportDialog.mockClear();
  });

  test("the pageload span carries #edit but not the id", async () => {
    await span_sent("pageload");
    expect(expect_no_ids()).toContain("/#edit");
  }, 10000);

  // Manual Feedback and "Click on nothing" are sent at the default level
  // (info); repair_nest sends a warning.
  test.each(["fatal", "error", "warning", "log", "info", "debug"] as const)(
    "a message event at level %s does not carry the id",
    async (level) => {
      Sentry.captureMessage(`message at ${level}`, level);
      await Sentry.flush(2000);
      const text = expect_no_ids();
      expect(text).toContain(`message at ${level}`);
      expect(text).toContain("/#edit");
    }
  );

  test("an exception does not carry the id", async () => {
    Sentry.captureException(new Error("boom-at-load"));
    await Sentry.flush(2000);
    expect(expect_no_ids()).toContain("boom-at-load");
  });

  // Moves, in order, from #edit=<id>. Each is followed by its navigation
  // span, an exception and a warning (both carry the navigation breadcrumb
  // with from / to).
  const moves: [string, () => void, string][] = [
    ["to the top page without a hash (pushState)", () => window.history.pushState(null, "", "/"), "/"],
    ["from no hash to #edit=<id> (pushState)", () => window.history.pushState(null, "", `/#edit=${IDS[1]}`), "/#edit"],
    [
      "to #view=<id> by a hash change",
      () => {
        window.location.hash = `view=${IDS[2]}`;
        // browsers fire popstate on a hash change; jsdom does not
        window.dispatchEvent(new PopStateEvent("popstate"));
      },
      "/#view",
    ],
    ["to #blank&record=<id> (pushState)", () => window.history.pushState(null, "", `/#blank&record=${IDS[3]}`), "/#blank&record"],
    ["back, to #view (history.back)", () => window.history.back(), "/#view"],
    ["back, to #edit (history.back)", () => window.history.back(), "/#edit"],
  ];
  test.each(moves)("navigation %s: no id in the span or the breadcrumb", async (_name, move, kept) => {
    move();
    await span_sent("navigation");
    Sentry.captureException(new Error("boom-after-move"));
    Sentry.captureMessage("warning-after-move", "warning");
    await Sentry.flush(2000);
    const text = expect_no_ids();
    expect(text).toContain("boom-after-move");
    expect(text).toContain("warning-after-move");
    expect(text).toContain(`localhost:3000${kept}"`);
  }, 10000);
});
