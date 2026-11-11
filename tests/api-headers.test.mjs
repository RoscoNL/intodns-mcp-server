import assert from "node:assert/strict";
import test from "node:test";
import { registerTools, withApiHeaders } from "../dist/server.js";

// The hosted /api/mcp route runs tool calls inside withApiHeaders() to name
// the end client to the API, so per-client rate limits apply to each remote
// MCP user instead of one bucket for the server's own IP.

function tool(name) {
  let handler;
  registerTools({ registerTool: (toolName, _config, fn) => { if (toolName === name) handler = fn; } });
  return handler;
}

test("tool calls inside withApiHeaders carry the extra headers; others do not", async (t) => {
  const seen = [];
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    seen.push(new Headers(init?.headers));
    return new Response(JSON.stringify({ domain: "example.com" }), { headers: { "content-type": "application/json" } });
  });
  const checkSpf = tool("check_spf");

  await withApiHeaders({ "x-intodns-mcp-client": "198.51.100.7" }, () => checkSpf({ domain: "example.com" }));
  await checkSpf({ domain: "example.com" });

  assert.equal(seen[0].get("x-intodns-mcp-client"), "198.51.100.7");
  assert.equal(seen[1].get("x-intodns-mcp-client"), null);
});
