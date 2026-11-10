import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// Directory reviews (Claude Connectors, ChatGPT apps) call every tool and
// reject one whose annotations do not match what it does, or whose hints are
// null instead of explicitly true/false. The catalog test checks the shape;
// this one ties each tool's annotation preset to the HTTP methods its handler
// uses, read from the source so a new tool cannot slip through.
//
// A read-only tool may still POST when the request only carries a payload to
// analyse and changes nothing a caller can see (an uploaded report, a raw
// email, a generator input). Those are listed by name; anything else that
// POSTs or DELETEs must not claim readOnlyHint.
const PAYLOAD_ONLY_POST = new Set([
  "analyze_raw_email",
  "parse_dmarc_report",
  "explain_issue",
  "generate_dns_fix",
  "generate_security_headers",
  "generate_spf",
  "generate_dmarc",
  "generate_tlsa",
  "scan_csp",
]);

const PRESETS = {
  READ_ONLY_TOOL: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  ADDITIVE_TOOL: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  ADDITIVE_IDEMPOTENT_TOOL: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
};

async function toolsFromSource() {
  const source = await readFile(new URL("../src/server.ts", import.meta.url), "utf8");
  return source
    .split(/server\.registerTool\(\s*"/)
    .slice(1)
    .map((chunk) => {
      const name = chunk.slice(0, chunk.indexOf('"'));
      const body = chunk.split("server.registerTool")[0];
      const preset = body.match(/annotations:\s*([A-Z_]+)/)?.[1];
      return {
        name,
        preset,
        posts: /\b(apiPost|sitePost)\(/.test(body),
        deletes: /\bapiDelete\(/.test(body),
      };
    });
}

test("every tool uses a known annotation preset with explicit booleans", async () => {
  const tools = await toolsFromSource();
  assert.equal(tools.length, 45);
  for (const tool of tools) {
    assert.ok(tool.preset in PRESETS, `${tool.name} uses an unknown or inline annotation preset (${tool.preset})`);
    for (const [hint, value] of Object.entries(PRESETS[tool.preset])) {
      assert.equal(typeof value, "boolean", `${tool.preset}.${hint} is not a boolean`);
    }
  }
});

test("tools that write do not claim readOnlyHint", async () => {
  for (const tool of await toolsFromSource()) {
    const readOnly = PRESETS[tool.preset].readOnlyHint;
    if (tool.deletes) {
      assert.equal(readOnly, false, `${tool.name} sends DELETE but is annotated read-only`);
    }
    if (tool.posts && !PAYLOAD_ONLY_POST.has(tool.name)) {
      assert.equal(readOnly, false, `${tool.name} POSTs state but is annotated read-only`);
    }
    if (readOnly) {
      assert.equal(PRESETS[tool.preset].destructiveHint, false, `${tool.name} is read-only and destructive`);
    }
  }
});

test("payload-only POST allowlist names real read-only tools", async () => {
  const byName = new Map((await toolsFromSource()).map((tool) => [tool.name, tool]));
  for (const name of PAYLOAD_ONLY_POST) {
    const tool = byName.get(name);
    assert.ok(tool, `${name} in the allowlist does not exist`);
    assert.equal(tool.preset, "READ_ONLY_TOOL", `${name} is allowlisted but not read-only`);
    assert.ok(tool.posts, `${name} is allowlisted but does not POST`);
  }
});
