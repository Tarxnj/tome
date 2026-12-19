import { expectPresent } from "../../../test/expect-present.ts";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, expect, it, vi } from "vitest";
import { writeCatalog } from "../catalog/output.ts";
import { hydrateModelCatalog } from "../scripts/hydrate-model-catalog.ts";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { validateGeneratedModelData, validateModelDataDirectory } from "../catalog/model-data.ts";
import type { Model } from "../src/types.ts";

const roots: string[] = [];
const renameFailure = vi.hoisted(() => ({ destination: "", remaining: 0 }));
const writeFailure = vi.hoisted(() => ({ suffix: "", remaining: 0 }));
vi.mock("node:fs", async (original) => {
	const filesystem = await original<typeof import("node:fs")>();
	return {
		...filesystem,
		writeFileSync(file: string, content: string) {
			if (writeFailure.suffix && file.endsWith(writeFailure.suffix) && writeFailure.remaining-- > 0) {
				filesystem.writeFileSync(file, content.slice(0, 12));
				throw new Error("Fixture partial write failure");
			}
			return filesystem.writeFileSync(file, content);
		},
		renameSync(from: string, to: string) {
			if (to === renameFailure.destination && renameFailure.remaining-- > 0)
				throw new Error("Fixture rename failure");
			return filesystem.renameSync(from, to);
		},
	};
});
afterEach(() => {
	renameFailure.destination = "";
	renameFailure.remaining = 0;
	writeFailure.suffix = "";
	writeFailure.remaining = 0;
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function fixture() {
	const root = mkdtempSync(join(tmpdir(), "tome-catalog-output-"));
	roots.push(root);
	mkdirSync(join(root, "src/providers"), { recursive: true });
	writeFileSync(join(root, "src/models.generated.ts"), "export {};\n");
	copyFileSync(new URL("../src/model-catalog.ts", import.meta.url), join(root, "src/model-catalog.ts"));
	return root;
}
function model(id: string): Model<"fixture"> & { type: "chat" } {
	return {
		type: "chat",
		id,
		name: id,
		provider: "test",
		api: "fixture",
		baseUrl: "https://fixture.invalid",
		reasoning: false,
		input: ["text"],
		cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 1000,
		maxTokens: 100,
	};
}
function snapshot(root: string) {
	return Object.fromEntries(
		readdirSync(join(root, "src"), { recursive: true, encoding: "utf8" })
			.filter((file) => /\.(ts|json)$/.test(file))
			.map((file) => [file, readFileSync(join(root, "src", file), "utf8")]),
	);
}
const options = { dataOnly: false, jsonOnly: false, pretty: false };
it("writes usable typed catalogs and retains the separate JSON export", async () => {
	const root = fixture();
	writeCatalog(root, { test: [model("first")] }, { ...options, jsonOutputDir: join(root, "export") });
	expect(() => validateGeneratedModelData(root)).not.toThrow();
	const loaded = await import(pathToFileURL(join(root, "src/models.generated.ts")).href);
	expect(loaded.MODELS.test.first).toMatchObject({ id: "first", api: "fixture", provider: "test" });
	expect(JSON.parse(readFileSync(join(root, "export/models.all.json"), "utf8"))).toEqual({ test: [model("first")] });
});
it("rejects invalid replacements before changing the existing files", () => {
	const root = fixture();
	writeCatalog(root, { test: [model("first")] }, options);
	const previous = snapshot(root);
	expect(() => writeCatalog(root, { test: [{ ...model("second"), maxTokens: 0 }] }, options)).toThrow(
		"invalid maxTokens",
	);
	expect(snapshot(root)).toEqual(previous);
	expect(readdirSync(join(root, "src/providers")).some((name) => name.startsWith(".catalog-output-"))).toBe(false);
});

it("validates staged values before reading the previous generated source", () => {
	const root = fixture();
	rmSync(join(root, "src/models.generated.ts"));
	expect(() => writeCatalog(root, { test: [{ ...model("invalid"), maxTokens: 0 }] }, options)).toThrow(
		"invalid maxTokens",
	);
});

it("emits valid identifiers for provider names containing punctuation", async () => {
	const root = fixture();
	writeCatalog(root, { "test.custom": [{ ...model("first"), provider: "test.custom" }] }, options);
	const loaded = await import(pathToFileURL(join(root, "src/models.generated.ts")).href);
	expect(loaded.MODELS["test.custom"].first).toMatchObject({ id: "first", provider: "test.custom" });
});
it("reports invalid manifest and model fields in a stable order", () => {
	const root = fixture();
	writeCatalog(root, { test: [model("first")] }, options);
	const data = join(root, "src/providers/data");
	const content = `${JSON.stringify({ fixture: { "chat:first": { ...model("wrong"), type: "invalid" } } })}\n`;
	writeFileSync(join(data, "test.json"), content);
	writeFileSync(
		join(data, ".manifest.json"),
		JSON.stringify({
			schemaVersion: 5,
			generatedAt: "invalid",
			structureHash: "invalid",
			files: { "test.json": createHash("sha256").update(content).digest("hex") },
		}),
	);
	expect(() => validateModelDataDirectory({ test: { "chat:first": "fixture" } }, data)).toThrow(
		"Invalid generated model data:\n" +
			"  - model data schema is 5, expected 6\n" +
			"  - model data manifest has an invalid generation timestamp\n" +
			"  - model data generation stamp does not match the generated catalog\n" +
			'  - test/first has id "wrong", expected "first"\n' +
			'  - test/first has type "invalid", expected "chat", "image", or "classifier"\n' +
			"  - test/chat:first has mismatched type/id identity",
	);
});
it("identifies the provider when hydration rejects a malformed catalog entry", () => {
	const root = fixture();
	writeCatalog(root, { test: [model("first")] }, options);
	const previous = snapshot(root);
	const input = join(root, "catalog.json");
	writeFileSync(input, JSON.stringify({ test: [{ type: "chat", id: "first" }] }));
	expect(() => hydrateModelCatalog(root, input)).toThrow("Model catalog has an invalid entry for provider test");
	expect(snapshot(root)).toEqual(previous);
});
it("updates values without rewriting types and removes obsolete generated shards on full generation", () => {
	const root = fixture();
	writeCatalog(root, { test: [model("first")] }, options);
	const types = readFileSync(join(root, "src/models.generated.ts"), "utf8");
	writeCatalog(root, { test: [{ ...model("first"), name: "Updated" }] }, { ...options, dataOnly: true });
	expect(readFileSync(join(root, "src/models.generated.ts"), "utf8")).toBe(types);
	const values = JSON.parse(readFileSync(join(root, "src/providers/data/test.json"), "utf8"));
	expect(values.fixture["chat:first"].name).toBe("Updated");
	writeFileSync(join(root, "src/providers/obsolete.models.ts"), "export {};\n");
	writeCatalog(root, { test: [model("second")] }, options);
	expect(readdirSync(join(root, "src/providers"))).not.toContain("obsolete.models.ts");
	expect(() => validateGeneratedModelData(root)).not.toThrow();
});
it("restores the previous catalog when activating a replacement fails", () => {
	const root = fixture();
	writeCatalog(root, { test: [model("first")] }, options);
	const previous = snapshot(root);
	renameFailure.destination = join(root, "src/providers/data");
	renameFailure.remaining = 1;
	expect(() => writeCatalog(root, { test: [model("second")] }, options)).toThrow("Fixture rename failure");
	expect(snapshot(root)).toEqual(previous);
});
it.each(["src/models.generated.ts", "src/providers/data"])(
	"preserves a recovery copy if activation and restoration of %s both fail",
	(target) => {
		const root = fixture();
		writeCatalog(root, { test: [model("first")] }, options);
		renameFailure.destination = join(root, target);
		renameFailure.remaining = 2;
		expect(() => writeCatalog(root, { test: [model("second")] }, options)).toThrow("Recovery copy preserved");
		const stage = readdirSync(join(root, "src/providers")).find((name) => name.startsWith(".catalog-output-"));
		expect(stage).toBeDefined();
		const recovery = join(root, "src/providers", expectPresent(stage), "previous");
		expect(() => validateGeneratedModelData(recovery)).not.toThrow();
		expect(
			JSON.parse(readFileSync(join(recovery, "src/providers/data/test.json"), "utf8")).fixture["chat:first"].id,
		).toBe("first");
	},
);

it("a partially failed JSON-only export leaves the previous export and bundled catalog unchanged", () => {
	const root = fixture();
	const directory = join(root, "export");
	writeCatalog(root, { test: [model("first")] }, { ...options, jsonOutputDir: directory });
	const previous = snapshot(root);
	const exported = () =>
		Object.fromEntries(
			readdirSync(directory, { recursive: true, encoding: "utf8" })
				.filter((file) => file.endsWith(".json"))
				.map((file) => [file, readFileSync(join(directory, file), "utf8")]),
		);
	const previousExport = exported();
	writeFailure.suffix = "models.all.json";
	writeFailure.remaining = 1;
	expect(() =>
		writeCatalog(root, { test: [model("second")] }, { ...options, jsonOnly: true, jsonOutputDir: directory }),
	).toThrow("Fixture partial write failure");
	expect(exported()).toEqual(previousExport);
	expect(snapshot(root)).toEqual(previous);
});

it("allows a reduced JSON-only export without changing bundled providers", () => {
	const root = fixture();
	writeCatalog(root, { test: [model("first")], other: [{ ...model("other"), provider: "other" }] }, options);
	const previous = snapshot(root);
	const directory = join(root, "export");
	writeCatalog(root, { test: [model("second")] }, { ...options, jsonOnly: true, jsonOutputDir: directory });
	expect(snapshot(root)).toEqual(previous);
	expect(JSON.parse(readFileSync(join(directory, "providers.json"), "utf8"))).toEqual(["test"]);
});

it("rejects an incomplete non-strict catalog without deleting a provider's working imports", () => {
	const root = fixture();
	const other = { ...model("other"), provider: "other" };
	writeCatalog(root, { test: [model("first")], other: [other] }, options);
	writeFileSync(join(root, "src/providers/other.ts"), 'export { OTHER_MODELS } from "./other.models.ts";\n');
	const previous = snapshot(root);
	expect(() => writeCatalog(root, { test: [model("second")] }, options)).toThrow("missing providers: other");
	expect(snapshot(root)).toEqual(previous);
	expect(() => validateGeneratedModelData(root)).not.toThrow();
});

it.each(["test.models.ts", "models.generated.ts", "test.json"])(
	"a partially failed %s write leaves every existing generated file intact",
	(suffix) => {
		const root = fixture();
		writeCatalog(root, { test: [model("first")] }, options);
		const previous = snapshot(root);
		writeFailure.suffix = suffix;
		writeFailure.remaining = 2;
		expect(() => writeCatalog(root, { test: [model("second")] }, options)).toThrow("Fixture partial write failure");
		expect(snapshot(root)).toEqual(previous);
		expect(() => validateGeneratedModelData(root)).not.toThrow();
	},
);

it("a failed generated-source activation restores all earlier replacements and preserves handwritten source", () => {
	const root = fixture();
	writeCatalog(root, { test: [model("first")] }, options);
	writeFileSync(join(root, "src/providers/test.ts"), "export const handwritten = true;\n");
	const previous = snapshot(root);
	renameFailure.destination = join(root, "src/models.generated.ts");
	renameFailure.remaining = 1;
	expect(() => writeCatalog(root, { test: [model("second")] }, options)).toThrow("Fixture rename failure");
	expect(snapshot(root)).toEqual(previous);
	expect(() => validateGeneratedModelData(root)).not.toThrow();
});

it.each(["models.dev", "openrouter"])("non-strict generation refuses activation after a %s outage", (source) => {
	const generator = new URL("../catalog/generate.ts", import.meta.url).href;
	const output = new URL("../catalog/output.ts", import.meta.url).href;
	const child = spawnSync(
		process.execPath,
		[
			"--conditions=source",
			"--input-type=module",
			"-e",
			`
		import { registerHooks } from "node:module";
		registerHooks({ load(url, context, next) {
			return url === ${JSON.stringify(output)} ? { format: "module", shortCircuit: true, source: 'export function writeCatalog() { throw new Error("Unexpected catalog activation"); }' } : next(url, context);
		} });
		globalThis.fetch = async (url) => {
			if (String(url).includes(${JSON.stringify(source)})) throw new Error("Fixture catalog source outage");
			if (String(url).includes("type=decision")) return Response.json({"typesafe/jev-latest": {type: "decision", name: "Fixture"}});
			return Response.json({});
		};
		process.argv = [process.execPath, ${JSON.stringify(generator)}];
		await import(${JSON.stringify(generator)});
	`,
		],
		{ encoding: "utf8", timeout: 10000 },
	);
	expect(child.status).toBe(1);
	expect(child.stderr).toContain("Fixture catalog source outage");
	expect(child.stderr).not.toContain("Unexpected catalog activation");
	expect(child.stdout).not.toContain("Generated");
});
