import { expectPresent } from "../../../test/expect-present.ts";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createModels, fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall, Type } from "@tome/ai";
import { afterEach, describe, expect, it } from "vitest";
import { loadExtensionModule, watchExtensionModules } from "../src/extensions/watch-node.ts";
import {
	createExtensionReloader,
	conversationId,
	requireConversation,
	createRegistry,
	createRuntime,
	defineAgent,
	defineExtension,
	defineTool,
	section,
} from "../src/index.ts";

const tempDirs: string[] = [];
afterEach(() => {
	while (tempDirs.length > 0) {
		rmSync(expectPresent(tempDirs.pop()), { recursive: true, force: true });
	}
});

describe("Extension and agent hot reload", () => {
	it("rejects a separate extension list instead of silently dropping it when a registry is supplied", () => {
		const registry = createRegistry();
		const extensions = [defineExtension({ name: "calendar" })];
		expect(() => createRuntime({ models: createModels(), registry, extensions })).toThrow(/registry.*extensions/i);
		expect(registry.version()).toBe(0);
	});

	it("atomically reloads extensions in registry and preserves previous state on validation failure", () => {
		const registry = createRegistry([
			defineExtension({
				name: "alpha",
				tools: [
					defineTool({
						name: "greet",
						description: "v1",
						parameters: Type.Object({}),
						async execute() {
							return { output: [{ type: "text", text: "hello v1" }] };
						},
					}),
				],
			}),
		]);
		expect(registry.version()).toBe(0);

		let notifyCount = 0;
		registry.subscribe(() => notifyCount++);

		expect(() => registry.reload([defineExtension({ name: "alpha" }), defineExtension({ name: "" })])).toThrow(
			/non-empty string/,
		);
		expect(notifyCount).toBe(0);
		expect(registry.version()).toBe(0);
		expect(registry.snapshot().tools()[0]?.tool.description).toBe("v1");

		registry.reload([
			defineExtension({
				name: "alpha",
				tools: [
					defineTool({
						name: "greet",
						description: "v2",
						parameters: Type.Object({}),
						async execute() {
							return { output: [{ type: "text", text: "hello v2" }] };
						},
					}),
				],
			}),
			defineExtension({ name: "beta" }),
		]);
		expect(notifyCount).toBe(1);
		expect(registry.version()).toBe(1);
		expect(
			registry
				.snapshot()
				.installed()
				.map((e) => e.name),
		).toEqual(["alpha", "beta"]);
		expect(registry.snapshot().tools()[0]?.tool.description).toBe("v2");
	});

	it("never replaces a registration owned by another loader, even after an external replacement", async () => {
		const local = defineExtension({ name: "calendar" });
		const registry = createRegistry([local]);
		let batch = [defineExtension({ name: "calendar" })];
		const loader = createExtensionReloader({ registry, load: () => batch });
		await expect(loader.reload()).rejects.toThrow(/calendar/);
		expect(registry.snapshot().extension("calendar")).toBe(local);
		registry.uninstall(local);
		await loader.reload();
		registry.install(local);
		batch = [];
		await loader.reload();
		expect(registry.snapshot().extension("calendar")).toBe(local);
	});

	it("refreshes local helper imports on explicit reload and file edits in native Node", async () => {
		// Use Node's module cache and resolver hooks for this test instead of the Vite module runner.
		const native: typeof import("../src/extensions/watch-node.ts") = createRequire(import.meta.url)(
			"../src/extensions/watch-node.ts",
		);
		const folder = mkdtempSync(join(tmpdir(), "tome-watch-"));
		tempDirs.push(folder);
		const alias = `${folder}-alias`;
		symlinkSync(folder, alias, "junction");
		tempDirs.push(alias);
		const main = join(alias, "plugin.mjs");
		const helper = join(folder, "helper.mjs");
		writeFileSync(main, 'import { value } from "./helper.mjs"; export default { name: value };');
		writeFileSync(helper, 'export const value = "one";');
		expect((await native.loadExtensionModule(main))[0]?.name).toBe("one");
		writeFileSync(helper, 'export const value = "two";');
		expect((await native.loadExtensionModule(main))[0]?.name).toBe("two");
		const registry = createRegistry();
		const watcher = await native.watchExtensionModules({ registry, paths: [main], debounceMs: 10 });
		try {
			writeFileSync(helper, 'export const value = "three";');
			await expect
				.poll(
					() =>
						registry
							.snapshot()
							.installed()
							.map((e) => e.name),
					{ timeout: 5000 },
				)
				.toEqual(["three"]);
		} finally {
			watcher.close();
		}
	});

	it("picks up edits made while the initial extension factory was loading", async () => {
		const native: typeof import("../src/extensions/watch-node.ts") = createRequire(import.meta.url)(
			"../src/extensions/watch-node.ts",
		);
		const folder = mkdtempSync(join(tmpdir(), "tome-loading-"));
		tempDirs.push(folder);
		const main = join(folder, "plugin.mjs");
		writeFileSync(
			main,
			'import { writeFileSync } from "node:fs"; export default () => { writeFileSync(new URL(import.meta.url), \'export default {name:"ready"}\'); return { name: "starting" }; }',
		);
		const watcher = await native.watchExtensionModules({ registry: createRegistry(), paths: [main], debounceMs: 10 });
		try {
			await expect.poll(watcher.managed, { timeout: 3000 }).toEqual(["ready"]);
		} finally {
			watcher.close();
		}
	});

	it("hot-reloads managed extensions via createExtensionReloader without touching unmanaged extensions", async () => {
		const registry = createRegistry([defineExtension({ name: "core-unmanaged" })]);
		let version = 1;
		const reloader = createExtensionReloader({
			registry,
			load: () =>
				version === 1
					? [defineExtension({ name: "plugin-a" }), defineExtension({ name: "plugin-b" })]
					: [defineExtension({ name: "plugin-a" }), defineExtension({ name: "plugin-c" })],
		});

		const first = await reloader.reload();
		expect(first.installed).toEqual(["plugin-a", "plugin-b"]);
		expect(first.removed).toEqual([]);
		expect(
			registry
				.snapshot()
				.installed()
				.map((e) => e.name),
		).toEqual(["core-unmanaged", "plugin-a", "plugin-b"]);

		version = 2;
		const second = await reloader.reload();
		expect(second.installed).toEqual(["plugin-a", "plugin-c"]);
		expect(second.removed).toEqual(["plugin-b"]);
		expect(
			registry
				.snapshot()
				.installed()
				.map((e) => e.name),
		).toEqual(["core-unmanaged", "plugin-a", "plugin-c"]);
	});

	it("hot-reloads a live agent blueprint (instructions + tools) on an active conversation without losing history", async () => {
		const scripted = fauxProvider();
		scripted.setResponses([
			fauxAssistantMessage([fauxToolCall("version_tool", {})]),
			fauxAssistantMessage([fauxText("Turn 1 saw v1")]),
			fauxAssistantMessage([fauxToolCall("version_tool", {})]),
			fauxAssistantMessage([fauxText("Turn 2 saw v2")]),
		]);
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		const makeBlueprint = (ver: string) =>
			defineAgent({
				name: "coder",
				model: { provider: model.provider, modelId: model.id },
				instructions: `System prompt ${ver}`,
				sections: [section("banner", () => `Banner ${ver}`)],
				tools: [
					defineTool({
						name: "version_tool",
						description: `Returns ${ver}`,
						parameters: Type.Object({}),
						async execute() {
							return { output: [{ type: "text", text: `tool:${ver}` }] };
						},
					}),
				],
			});

		const runtime = createRuntime({ models });
		try {
			const conv = await runtime.fromAgent(makeBlueprint("v1"));
			const r1 = await conv.prompt("First turn");
			expect(r1.submission.status).toBe("done");
			const firstToolOut = r1.messages.find((m) => m.role === "toolResult");
			expect(firstToolOut?.content).toEqual([{ type: "text", text: "tool:v1" }]);

			const reloaded = await runtime.reloadAgent(makeBlueprint("v2"), { conversations: "matching" });
			expect(reloaded.extensionsReloaded).toEqual(["agent:coder"]);
			expect(reloaded.conversationsUpdated).toEqual([conv.id]);

			const updatedAgent = await conv.agent();
			expect(updatedAgent.instructions).toBe("System prompt v2");

			const r2 = await conv.prompt("Second turn");
			expect(r2.submission.status).toBe("done");
			const secondToolOut = r2.messages.filter((m) => m.role === "toolResult").at(-1);
			expect(secondToolOut?.content).toEqual([{ type: "text", text: "tool:v2" }]);

			const page = await conv.entries({ order: "ascending" }, 50);
			expect(page.items.length).toBeGreaterThanOrEqual(4);
		} finally {
			await runtime.close();
		}
	});

	it("loads and hot-reloads an ESM extension file from disk with watchExtensionModules", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-hot-reload-"));
		tempDirs.push(dir);
		const extFile = join(dir, "plugin.mjs");
		writeFileSync(
			extFile,
			`export default {
				name: "disk-plugin",
				tools: [{
					name: "disk_echo",
					description: "v1",
					parameters: { type: "object", properties: {} },
					async execute() { return { output: [{ type: "text", text: "from-disk-v1" }] }; },
				}],
			};\n`,
		);

		const loadedV1 = await loadExtensionModule(extFile);
		expect(loadedV1[0]?.tools?.[0]?.description).toBe("v1");

		const registry = createRegistry();
		const watcher = await watchExtensionModules({ registry, paths: [extFile], debounceMs: 25 });
		try {
			expect(registry.snapshot().tools()[0]?.tool.description).toBe("v1");

			writeFileSync(
				extFile,
				`export default {
					name: "disk-plugin",
					tools: [{
						name: "disk_echo",
						description: "v2",
						parameters: { type: "object", properties: {} },
						async execute() { return { output: [{ type: "text", text: "from-disk-v2" }] }; },
					}],
				};\n`,
			);
			const result = await watcher.reload();
			expect(result.installed).toEqual(["disk-plugin"]);
			expect(registry.snapshot().tools()[0]?.tool.description).toBe("v2");
		} finally {
			watcher.close();
		}
	});

	it("preserves unchanged startup-job extensions when hot-reloading other extensions after runtime startup", async () => {
		const jobExt = defineExtension({
			name: "startup-jobs",
			activities: { ping: async () => "pong" },
		});
		const registry = createRegistry([jobExt]);
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const runtime = createRuntime({ models, registry });
		try {
			const reloader = createExtensionReloader({
				registry,
				load: () => [defineExtension({ name: "dynamic-ext" })],
			});
			const res = await reloader.reload();
			expect(res.installed).toEqual(["dynamic-ext"]);
			expect(
				registry
					.snapshot()
					.installed()
					.map((e) => e.name),
			).toEqual(["startup-jobs", "dynamic-ext"]);
		} finally {
			await runtime.close();
		}
	});
});

it("keeps a published reload successful if observers fail and preserves actual load errors", async () => {
	const registry = createRegistry([]);
	const observer = new Error("observer failed");
	const loadFailure = new Error("bad file");
	let valid = true;
	const reported: unknown[] = [];
	const loader = createExtensionReloader({
		registry,
		load: () => {
			if (!valid) throw loadFailure;
			return [defineExtension({ name: "calendar" })];
		},
		onReload() {
			throw observer;
		},
		onError(error) {
			reported.push(error);
			throw new Error("broken reporter");
		},
	});
	await expect(loader.reload()).resolves.toMatchObject({ installed: ["calendar"] });
	valid = false;
	await expect(loader.reload()).rejects.toBe(loadFailure);
	expect(registry.version()).toBe(1);
	expect(reported).toEqual([observer, loadFailure]);
});

it("loads named exports and validates every factory result before registering any extension", async () => {
	const dir = mkdtempSync(join(tmpdir(), "tome-exports-"));
	tempDirs.push(dir);
	const entry = (name: string, source: string) => {
		const path = join(dir, `${name}.mjs`);
		writeFileSync(path, source);
		return path;
	};
	const single = entry("single", 'export const extension = { name: "notes" };');
	const many = entry("many", 'export async function extensions() {return [{name:"first"}, {name:"second"}]}');
	expect(await loadExtensionModule(single, { cacheBust: false })).toEqual([{ name: "notes" }]);
	expect((await loadExtensionModule(many)).map((ext) => ext.name)).toEqual(["first", "second"]);
	await expect(loadExtensionModule(entry("empty", "export {}"))).rejects.toThrow(/must export/);
	await expect(loadExtensionModule(entry("invalid", "export default false"))).rejects.toThrow(/must export/);
	const registry = createRegistry();
	const mixed = entry("mixed", 'export const extensions = [{name:"valid"},null];');
	await expect(watchExtensionModules({ registry, paths: [single, mixed] })).rejects.toThrow(/non-extension value/);
	expect(registry.version()).toBe(0);
});

it("reloads one conversation while keeping its local settings and leaving its sibling unchanged", async () => {
	const runtime = createRuntime({ models: createModels() });
	try {
		const agent = defineAgent({ name: "author", instructions: "First" });
		const first = await runtime.fromAgent(agent, { agent: { cwd: "/project/one" } });
		const second = await runtime.fromAgent(agent);
		const current = await requireConversation(runtime, first.id);
		await expect(requireConversation(runtime, conversationId(9999))).rejects.toMatchObject({
			name: "ConversationNotFound",
		});
		const before = await current.agent();
		const result = await current.reloadAgent(
			defineAgent({ name: "author", instructions: "Revised", cwd: "/shared", maxTurns: 10 }),
			{ preserveFields: ["cwd", "maxTurns"] },
		);
		expect(result.conversationsUpdated).toEqual([first.id]);
		expect((await current.agent()).instructions).toBe("Revised");
		expect((await current.agent()).cwd).toBe("/project/one");
		expect((await current.agent()).maxTurns).toBe(before.maxTurns);
		expect((await second.agent()).instructions).toBe("First");
	} finally {
		await runtime.close();
	}
});
