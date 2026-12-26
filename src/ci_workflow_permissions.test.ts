// @vitest-environment node
// Guard for 7092541: the CI workflows run npm scripts (and the packages they
// install) with GITHUB_TOKEN, so each workflow declares a read-only token at
// the top level, and no job asks for write access.
// (code-scanning alert actions/missing-workflow-permissions)
//
// The workflows are read as YAML (js-yaml, installed at the root with
// firebase-tools), so anchors, quotes, escapes, tags and block scalars come
// out as the values GitHub sees, and only the `permissions` keys (top level
// and jobs.<id>) are judged: a `write` elsewhere (env, a step name) is not
// a token permission.
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

const ROOT = join(__dirname, "..");
const { load } = createRequire(join(ROOT, "package.json"))("js-yaml") as {
  load: (text: string) => unknown;
};
const WORKFLOWS = join(ROOT, ".github", "workflows");
const files = readdirSync(WORKFLOWS).filter((f) => /\.ya?ml$/.test(f));

const is_map = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

// Why a `permissions` value is not read-only, or null when it is. Read-only
// means `read-all`, `{}`, or a map whose every scope is `read` or `none`.
const not_read_only = (permissions: unknown): string | null => {
  if (permissions === "read-all") return null;
  if (is_map(permissions)) {
    for (const [scope, level] of Object.entries(permissions)) {
      if (level !== "read" && level !== "none") return `${scope}: ${String(level)}`;
    }
    return null;
  }
  return String(permissions);
};

// Every problem with the token permissions of a workflow (empty when fine).
const problems = (text: string): string[] => {
  const workflow = load(text);
  if (!is_map(workflow)) return ["not a YAML map"];
  const found: string[] = [];
  if (!("permissions" in workflow)) found.push("no top-level permissions");
  else {
    const p = not_read_only(workflow.permissions);
    if (p !== null) found.push(`top level: ${p}`);
  }
  const jobs = is_map(workflow.jobs) ? workflow.jobs : {};
  for (const [id, job] of Object.entries(jobs)) {
    if (!is_map(job) || !("permissions" in job)) continue;
    const p = not_read_only(job.permissions);
    if (p !== null) found.push(`jobs.${id}: ${p}`);
  }
  return found;
};

const TOP = "permissions:\n  contents: read\n";
const job = (lines: string) => `${TOP}jobs:\n  a:\n    runs-on: ubuntu-latest\n${lines}`;

describe("the permissions check itself", () => {
  test.each([
    ["write-all at the top", "permissions: write-all\n"],
    ["no top-level permissions", "jobs:\n  a:\n    runs-on: ubuntu-latest\n"],
    ["a write scope at the top", "permissions:\n  contents: write\n"],
    ["write-all in a job", job("    permissions: write-all\n")],
    ["a write scope in a job", job("    permissions:\n      pull-requests: write\n")],
    ["flow mapping", job("    permissions: { contents: write }\n")],
    ["flow mapping, mixed", job("    permissions: {contents: read, packages: write}\n")],
    ["double quotes", job('    permissions:\n      contents: "write"\n')],
    ["single quotes", job("    permissions:\n      contents: 'write'\n")],
    ["quoted key and value", job('    permissions: {"contents": "write"}\n')],
    ["quoted write-all", job('    permissions: "write-all"\n')],
    ["multi-line flow mapping", job("    permissions: {\n      contents: write\n    }\n")],
    ["anchor and alias", job("    env:\n      MODE: &w write\n    permissions:\n      contents: *w\n")],
    ["block scalar", job("    permissions:\n      contents: >-\n        write\n")],
    ["escape", job('    permissions:\n      contents: "\\x77rite"\n')],
    ["tag", job("    permissions:\n      contents: !!str write\n")],
    ["an unknown level", job("    permissions:\n      contents: admin\n")],
  ])("finds a problem: %s", (_name, text) => {
    expect(problems(text)).not.toEqual([]);
  });

  test.each([
    ["read scopes", TOP],
    ["read-all", "permissions: read-all\n"],
    ["empty", "permissions: {}\n"],
    ["flow mapping", "permissions: { contents: read, pull-requests: none }\n"],
    ["quoted read", 'permissions:\n  contents: "read"\n'],
    ["a job without permissions", job("    steps:\n      - run: echo ok\n")],
    ["a read-only job", job("    permissions:\n      contents: read\n")],
    ["write in env", job("    env:\n      ACCESS: write\n")],
    ["write-all in a string", job('    env:\n      NOTE: "this job has permissions: write-all elsewhere"\n')],
    ["a step named write", job("    steps:\n      - name: write the report\n        run: echo 'write'\n")],
    ["a comment", `${TOP}# contents: write\n`],
  ])("finds none: %s", (_name, text) => {
    expect(problems(text)).toEqual([]);
  });
});

describe("CI workflows: GITHUB_TOKEN is read-only", () => {
  test("there are workflows to check", () => {
    expect(files).toContain("kozaneba-ci.yml");
  });

  test.each(files)("%s: top-level permissions are read-only and no job asks for write", (f) => {
    expect(problems(readFileSync(join(WORKFLOWS, f), "utf8"))).toEqual([]);
  });
});
