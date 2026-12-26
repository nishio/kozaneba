// Helpers for the tests of functions/src/index.ts (src/functions_*.test.ts).
// functions/ has no test runner of its own and its lint/build cover every .ts
// file there, so those tests live with the app's unit tests (`npm test`).
//
// - load_functions: imports functions/src/index.ts with firebase-functions
//   (onRequest hands back the handler) and firebase-admin replaced.
// - serve: runs a handler in a real Express app with the body parsers of
//   Cloud Functions, on a free port of 127.0.0.1.
// - CALLS / send: the ways a request can reach the handler, as a table, and
//   sending one row of it over HTTP.
import { existsSync, readFileSync } from "node:fs";
import { request, type Server } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { vi } from "vitest";

export type Handler = (req: unknown, res: unknown) => unknown;

const FUNCTIONS_DIR = join(__dirname, "..", "functions");

// The files that functions/src/index.ts loads for `spec` from functions/'s own
// node_modules, if they are installed there (a developer who builds functions
// has them; CI's unit job does not). Mocking the bare name alone misses them,
// and then the real package runs.
const installed_files = (spec: string): string[] => {
  const [pkg, ...rest] = spec.split("/");
  const dir = join(FUNCTIONS_DIR, "node_modules", pkg!);
  if (!existsSync(join(dir, "package.json"))) return [];
  const { exports } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const files: string[] = [];
  const collect = (e: unknown, key = ""): void => {
    if (typeof e === "string") {
      if (key !== "types") files.push(join(dir, e));
    } else if (e !== null && typeof e === "object") {
      for (const [k, v] of Object.entries(e)) collect(v, k);
    }
  };
  collect(exports?.[["."].concat(rest).join("/")]);
  return files;
};

// Imports functions/src/index.ts with these packages replaced by `fakes`
// (spec -> module factory), whether or not functions/node_modules is installed.
export const load_functions = async (
  fakes: Record<string, () => Record<string, unknown>>
): Promise<Record<string, Handler>> => {
  for (const [spec, fake] of Object.entries(fakes)) {
    for (const id of [spec, ...installed_files(spec)]) vi.doMock(id, fake);
  }
  // A path in a variable keeps the app's tsc (`npm run build`) from following
  // this import into functions/, whose packages the app does not install.
  const path = "../functions/src/index";
  return import(/* @vite-ignore */ path);
};

export const FIREBASE_FUNCTIONS_FAKE = () => ({
  https: { onRequest: (handler: unknown) => handler },
});

// Express 5 reads a query string the "simple" way (tags[]=a stays a key
// named "tags[]"), Express 4 the "extended" way (an array). The tests run
// both, whichever Express is installed.
export type QueryParser = "simple" | "extended";

// A real Express app around `handler`, with the body parsers of Cloud
// Functions: JSON -> object, text -> string, a form -> object, anything else
// -> Buffer. Express is the copy firebase-functions uses when
// functions/node_modules is installed, otherwise the root one (installed with
// firebase-tools); with neither, this throws and the test fails.
export const serve = async (handler: Handler, query_parser: QueryParser) => {
  const express = createRequire(join(FUNCTIONS_DIR, "package.json"))("express");
  const app = express();
  app.set("query parser", query_parser);
  app.use(
    express.json(),
    express.text(),
    express.urlencoded({ extended: true }),
    express.raw({ type: () => true })
  );
  app.use((req: unknown, res: unknown, next: (e: unknown) => void) => {
    Promise.resolve(handler(req, res)).catch(next);
  });
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
};

// The ways a request can arrive, one axis each.
export const AXES = {
  method: ["POST", "GET", "PUT", "PATCH", "DELETE", "OPTIONS"],
  // json -> object, form -> object, text -> string, none -> Buffer
  content_type: ["json", "form", "text", "none"],
  size: ["small", "large", "empty"],
  accept: ["*/*", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"],
  origin: ["", "https://another-site.example"],
  sec_fetch_dest: ["", "document"],
  user_agent: [
    "node",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  ],
  query: [false, true],
  query_parser: ["simple", "extended"],
} as const;
export type Call = { [K in keyof typeof AXES]: (typeof AXES)[K][number] };

// Rows in which every pair of values of two axes appears at least once
// (all-pairs), built greedily and deterministically.
export const pairwise = <T extends Record<string, readonly unknown[]>>(
  axes: T
): { [K in keyof T]: T[K][number] }[] => {
  const names = Object.keys(axes);
  const sizes = names.map((n) => axes[n]!.length);
  const key = (i: number, a: number, j: number, b: number) => `${i}:${a}|${j}:${b}`;
  const uncovered = new Set<string>();
  for (let i = 0; i < names.length; i++)
    for (let j = i + 1; j < names.length; j++)
      for (let a = 0; a < sizes[i]!; a++)
        for (let b = 0; b < sizes[j]!; b++) uncovered.add(key(i, a, j, b));
  const rows: number[][] = [];
  while (uncovered.size > 0) {
    const [i, a, j, b] = uncovered.values().next().value!.split(/[:|]/).map(Number) as number[];
    const row = names.map(() => -1);
    row[i!] = a!;
    row[j!] = b!;
    for (let k = 0; k < names.length; k++) {
      if (row[k] !== -1) continue;
      let best = 0;
      let best_gain = -1;
      for (let v = 0; v < sizes[k]!; v++) {
        let gain = 0;
        row.forEach((w, m) => {
          if (w === -1 || m === k) return;
          if (uncovered.has(m < k ? key(m, w, k, v) : key(k, v, m, w))) gain++;
        });
        if (gain > best_gain) [best, best_gain] = [v, gain];
      }
      row[k] = best;
    }
    for (let p = 0; p < names.length; p++)
      for (let q = p + 1; q < names.length; q++) uncovered.delete(key(p, row[p]!, q, row[q]!));
    rows.push(row);
  }
  return rows.map(
    (row) => Object.fromEntries(names.map((n, k) => [n, axes[n]![row[k]!]])) as { [K in keyof T]: T[K][number] }
  );
};

// The table. The full product of AXES is 6 * 4 * 3 * 2^6 = 4608 rows. The
// method and the body size decide whether the handler uses the body at all,
// so every combination of those two is kept (18), and the other axes are
// all-pairs within each of them (8 rows): 144 rows, in which every value of
// every axis, and every pair of values of two axes, appears with every
// method and body size.
const { method: METHODS, size: SIZES, ...REST } = AXES;
export const CALLS: Call[] = METHODS.flatMap((method) =>
  SIZES.flatMap((size) => pairwise(REST).map((rest) => ({ method, size, ...rest }) as Call))
);

// x-www-form-urlencoded with nested keys (tags[0]=a), as a browser form
// or `qs` would write it.
const form_pairs = (value: unknown, prefix = ""): [string, string][] =>
  value !== null && typeof value === "object"
    ? Object.entries(value).flatMap(([k, v]) => form_pairs(v, prefix === "" ? k : `${prefix}[${k}]`))
    : [[prefix, String(value)]];

const PAD = "x".repeat(30000);

// The headers and body of `call` carrying `payload` (a string is sent as it is).
export const encode = (call: Call, payload: Record<string, unknown> | string) => {
  const headers: Record<string, string> = { Accept: call.accept, "User-Agent": call.user_agent };
  if (call.origin !== "") headers.Origin = call.origin;
  if (call.sec_fetch_dest !== "") headers["Sec-Fetch-Dest"] = call.sec_fetch_dest;
  if (call.size === "empty") return { headers, body: undefined };
  const value = typeof payload === "string" || call.size !== "large" ? payload : { ...payload, pad: PAD };
  let body: string;
  if (typeof value === "string") {
    body = value;
    if (call.content_type === "form") headers["Content-Type"] = "application/x-www-form-urlencoded";
  } else if (call.content_type === "form") {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(form_pairs(value)).toString();
  } else {
    body = JSON.stringify(value);
  }
  if (call.content_type === "json") headers["Content-Type"] = "application/json";
  if (call.content_type === "text") headers["Content-Type"] = "text/plain;charset=UTF-8";
  headers["Content-Length"] = String(Buffer.byteLength(body));
  return { headers, body };
};

export type Reply = { status: number; type: string; body: string };

// Sends one request (any method may carry a body) and reads the reply.
export const send = (
  base: string,
  call: Call,
  payload: Record<string, unknown> | string,
  query: string
): Promise<Reply> =>
  new Promise((resolve, reject) => {
    const { headers, body } = encode(call, payload);
    const url = `${base}/${call.query ? `?${query}` : ""}`;
    const req = request(url, { method: call.method, headers }, (res) => {
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => (data += chunk));
      res.on("end", () =>
        resolve({ status: res.statusCode ?? 0, type: String(res.headers["content-type"] ?? ""), body: data })
      );
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });

// One server per query parser for `handler`, and a way to send a row to the
// right one.
export const serve_calls = async (handler: Handler) => {
  const servers = { simple: await serve(handler, "simple"), extended: await serve(handler, "extended") };
  return {
    send: (call: Call, payload: Record<string, unknown> | string, query: string) =>
      send(servers[call.query_parser].url, call, payload, query),
    close: async () => {
      await servers.simple.close();
      await servers.extended.close();
    },
  };
};

// A short name of a row for test titles.
export const describe_call = (c: Call) =>
  [
    c.method,
    c.content_type,
    c.size,
    c.accept === "*/*" ? "" : "accept-html",
    c.origin === "" ? "" : "origin",
    c.sec_fetch_dest === "" ? "" : "dest-document",
    c.user_agent === "node" ? "" : "browser-ua",
    c.query ? `query(${c.query_parser})` : "",
  ]
    .filter((s) => s !== "")
    .join(" ");
