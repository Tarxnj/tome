import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

function declaration(name: string) {
	return readFileSync(new URL(`../docs/api/declarations/${name}.md`, import.meta.url), "utf8");
}

test("each overload points to its own source signature", () => {
	for (const [name, member] of [
		["agent/runtime/agent-runtime", "startWorkflow"],
		["spine/host/index", "constructor"],
	] as const) {
		const rows = declaration(name)
			.split("\n")
			.filter((line) => line.startsWith(`| \`${member}\` | [Source]`));
		const positions = rows.map((line) => line.match(/#L(\d+)\)/)?.[1]);
		expect(positions.length).toBeGreaterThan(1);
		expect(positions).not.toContain(undefined);
		expect(new Set(positions).size, name).toBe(positions.length);
	}
});

test.each([
	["ai/oauth", "ai/src/oauth.ts", "[key: string]"],
	["telemetry/index", "telemetry/src/index.ts", "[name: string]"],
])("%s links its index signature to the member's source line", (name, source, signature) => {
	const lines = readFileSync(new URL(`../packages/${source}`, import.meta.url), "utf8").split("\n");
	const line = lines.findIndex((text) => text.trimStart().startsWith(signature)) + 1;
	expect(line).toBeGreaterThan(0);
	const row = declaration(name)
		.split("\n")
		.find((text) => text.startsWith(`| \`${signature}`));
	expect(row).toContain(`packages/${source}#L${line})`);
});

test("a public type and the local schema it references are both documented", () => {
	const doc = declaration("spine/host/revision-store");
	expect(doc.match(/export type BuildInputs = Static<typeof BuildInputs>/g)).toHaveLength(1);
	expect(doc).toContain("declare const BuildInputs:");
	expect(doc).toContain("directFiles:");
});
