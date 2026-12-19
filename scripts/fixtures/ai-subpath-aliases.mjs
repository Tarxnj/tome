import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const aliases = [
	["api/cloudflare/client", "api/cloudflare/endpoints"],
	["api/google/shared", "api/google/protocol"],
	["api/mistral/conversations.lazy", "api/mistral/chat-completions.lazy"],
	["api/mistral/conversations", "api/mistral/chat-completions"],
	["api/openai/completions.lazy", "api/openai/chat-completions.lazy"],
	["api/openai/completions", "api/openai/chat-completions"],
	["api/openai/responses-shared", "api/openai/responses-codec"],
	["api/shared/classifier-shared", "api/shared/classifier-http"],
	["api/shared/system-one-shared", "api/shared/system-one-protocol"],
	["providers/cloudflare-stream", "providers/cloudflare-endpoints"],
	["providers/openrouter-api", "providers/openrouter-catalog"],
	["utils/estimate", "utils/token-estimates"],
	["utils/identity", "utils/client-identity"],
	["utils/validation", "utils/tool-validation"],
];

const { entrypointInventory } = JSON.parse(readFileSync(process.argv[2] ?? "docs/api/coverage.json", "utf8"));
const entries = entrypointInventory.map(({ entrypoint }) => entrypoint).filter((name) => name.startsWith("@tome/ai/"));
const specifiers = Object.groupBy(entries, (name) => import.meta.resolve(name));
for (const [target, names] of Object.entries(specifiers)) {
	if (names.length === 1) continue;
	const pair = aliases.find(([previous]) => names.includes(`@tome/ai/${previous}`));
	assert.ok(pair, `Undeclared AI module alias for ${target}`);
	assert.deepEqual(
		names.sort(),
		pair.map((name) => `@tome/ai/${name}`).sort(),
		`Unexpected AI import path for ${target}`,
	);
}

for (const [previous, current] of aliases) {
	const previousSpecifier = `@tome/ai/${previous}`;
	const currentSpecifier = `@tome/ai/${current}`;
	assert.equal(import.meta.resolve(previousSpecifier), import.meta.resolve(currentSpecifier));
	assert.equal(await import(previousSpecifier), await import(currentSpecifier));
}

const blocked = [
	"api/openai/completions-compat",
	"api/openai/completions-messages",
	"api/openai/completions-request",
	"api/openai/chat-completions-compat",
	"api/openai/chat-completions-messages",
	"api/openai/chat-completions-request",
];
for (const subpath of blocked)
	await assert.rejects(import(`@tome/ai/${subpath}`), { code: "ERR_PACKAGE_PATH_NOT_EXPORTED" });

console.log(`Verified ${aliases.length} AI subpath aliases and ${blocked.length} private paths.`);
