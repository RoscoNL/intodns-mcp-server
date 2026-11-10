import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { registerTools } from "../dist/server.js";

// openai-plugin/ is the ZIP uploaded at platform.openai.com/plugins for the
// ChatGPT plugin directory. The portal rejects an upload that breaks its field
// limits, and the review rejects test cases that name a tool the server does
// not have. Both are checked here instead of discovered after a review cycle.
// Limits: https://developers.openai.com/apps-sdk/deploy/submission

const root = new URL("../openai-plugin/", import.meta.url);
const readJson = async (path) => JSON.parse(await readFile(new URL(path, root), "utf8"));

function serverTools() {
  const tools = [];
  registerTools({ registerTool: (name, config) => tools.push({ name, ...config }) });
  return tools;
}

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

test("mcp.json points at the public streamable HTTP endpoint without headers", async () => {
  const mcp = await readJson("mcp.json");
  assert.equal(mcp.$schema, "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json");
  const servers = Object.values(mcp.mcpServers);
  assert.equal(servers.length, 1);
  // Public submission rejects nonempty server headers; the server needs no auth.
  assert.deepEqual(servers[0], { type: "streamable-http", url: "https://intodns.ai/api/mcp" });
});

test("plugin.json stays within the portal's field limits", async () => {
  const plugin = await readJson("plugin.json");
  assert.equal(plugin.$schema, "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json");
  assert.match(plugin.name, /^(?!.*(?:--|\.\.))[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/);
  assert.ok(plugin.name.length <= 64);
  assert.match(plugin.version, /^\d+\.\d+\.\d+$/);

  const ui = plugin.extensions["com.openai"].interface;
  assert.ok(ui.displayName.length <= 30, "displayName");
  assert.ok(ui.shortDescription.length <= 30, "shortDescription");
  assert.ok(ui.longDescription.length <= 4000, "longDescription");
  assert.ok(ui.developerName.length <= 80, "developerName");
  assert.ok(ui.category.trim());
  for (const key of ["websiteURL", "supportURL", "privacyPolicyURL", "termsOfServiceURL"]) {
    assert.match(ui[key], /^https:\/\//, key);
    assert.ok(ui[key].length <= 1024, key);
  }
  assert.ok(ui.defaultPrompt.length <= 3);
  for (const prompt of ui.defaultPrompt) assert.ok(prompt.length <= 128, prompt);
  assert.ok(ui.capabilities.length <= 20);
  for (const capability of ui.capabilities) assert.ok(capability.length <= 120, capability);

  assert.match(ui.brandColor, /^#[0-9A-Fa-f]{6}$/);
  const contrast = 1.05 / (luminance(ui.brandColor) + 0.05);
  assert.ok(contrast >= 2, `brandColor contrast against white is ${contrast.toFixed(2)}:1`);
});

test("the logo is a square PNG of at least 48 px", async () => {
  const plugin = await readJson("plugin.json");
  const png = await readFile(new URL(plugin.extensions["com.openai"].interface.logo, root));
  assert.equal(png.subarray(1, 4).toString("latin1"), "PNG");
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  assert.equal(width, height);
  assert.ok(width >= 48 && width <= 4096);
  assert.ok(png.length <= 5 * 1024 * 1024);
});

test("review test cases: exactly five positive and three negative, naming real tools", async () => {
  const plugin = await readJson("plugin.json");
  const { positive, negative } = plugin.extensions["com.openai"].review.test_cases;
  assert.equal(positive.length, 5);
  assert.equal(negative.length, 3);

  const names = new Set(serverTools().map((tool) => tool.name));
  for (const testCase of positive) {
    assert.ok(testCase.description.trim() && testCase.prompt.trim() && testCase.expected_behavior.trim());
    assert.ok(testCase.tools_triggered.length > 0);
    for (const tool of testCase.tools_triggered) assert.ok(names.has(tool), `unknown tool ${tool}`);
  }
  for (const testCase of negative) {
    assert.deepEqual(Object.keys(testCase).sort(), ["description", "prompt"]);
  }
});

test("the listing's claim of five state-changing tools matches the server", async () => {
  const plugin = await readJson("plugin.json");
  assert.match(plugin.extensions["com.openai"].interface.longDescription, /Five tools change state on IntoDNS.ai only/);
  const additive = serverTools().filter((tool) => tool.annotations.readOnlyHint === false);
  assert.equal(additive.length, 5);
  assert.ok(additive.every((tool) => tool.annotations.destructiveHint === false));
});
