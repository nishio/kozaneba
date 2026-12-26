import { beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { setGlobal } from "reactn";
import { INITIAL_GLOBAL_STATE } from "./Global/initializeGlobalState";

// Test for 6055c2a (A2-18): the app state attached to an event must not
// carry the ba id, the title, the writers' uids or kozane text, because anyone
// who knows the id of an anyone_writable ba can edit it. The old code called
// Sentry.setContext("global", getGlobal()) in beforeSend, which put the
// whole app state into the *next* event, so this test sends several events
// and checks every envelope that reaches the (fake) transport.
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

const SECRETS = [
  "secret-ba-id-6055c2a",
  "secret title 6055c2a",
  "secret-uid-owner",
  "secret-uid-coeditor",
  "secret-kozane-text",
  "secret@example.com",
];

describe("initSentry: the app state sent with events has no ba id, title, uids or text", () => {
  beforeAll(() => {
    setGlobal({
      ...INITIAL_GLOBAL_STATE,
      cloud_ba: SECRETS[0],
      title: SECRETS[1],
      writers: [SECRETS[2], SECRETS[3]],
      user: { uid: SECRETS[2], email: SECRETS[5] },
      itemStore: { k1: { id: "k1", type: "kozane", text: SECRETS[4] } },
      drawOrder: ["k1"],
    } as never);
    initSentry();
  });
  beforeEach(() => {
    sent.envelopes.length = 0;
    showReportDialog.mockClear();
  });

  test("exceptions and messages, sent one after another, carry none of the secrets", async () => {
    // Several events, because a context set in beforeSend only reaches the
    // event after it.
    Sentry.captureException(new Error("leak-check-1"));
    Sentry.captureMessage("leak-check-2");
    Sentry.captureException(new Error("leak-check-3"));
    Sentry.captureMessage("Manual Feedback leak-check-4");
    await Sentry.flush(2000);

    expect(sent.envelopes.length).toBeGreaterThanOrEqual(4);
    const all = JSON.stringify(sent.envelopes);
    // The kozaneba context is still there (counts and flags only).
    expect(all).toContain('"num_items":1');
    for (const secret of SECRETS) {
      expect(all, `"${secret}" was sent to Sentry`).not.toContain(secret);
    }
  });
});
