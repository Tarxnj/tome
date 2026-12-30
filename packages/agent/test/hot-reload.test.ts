import { expectPresent } from "../../../test/expect-present.ts";
import { mkdirSync, renameSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
	describePrompt,
	defineAgent,
	defineExtension,
	defineTool,
	resolveAgent,
	section,
} from "../src/index.ts";

// Test transitive imports with Node's module cache and resolver hooks.
const native: typeof import("../src/extensions/watch-node.ts") = createRequire(import.meta.url)(
	"../src/extensions/watch-node.ts",
);
const tempDirs: string[] = [];
afterEach(() => {
	while (tempDirs.length > 0) {
		rmSync(expectPresent(tempDirs.pop()), { recursive: true, force: true });
	}
});

describe("Extension and agent hot reload", () => {
	it("keeps prompt attribution with each agent when two extensions share registrations", () => {
		const registry = createRegistry();
		const tool = defineTool({
			name: "lookup",
			description: "Look up a title",
			parameters: Type.Object({}),
			async execute() {
				return { output: [] };
			},
		});
		const common = { tools: [tool], sections: [section("banner", () => "Library")] };
		registry.install({ name: "local", ...common });
		const original = resolveAgent({}, registry.snapshot());
		registry.reload([{ name: "remote", ...common }], { replaceAll: true });
		const current = resolveAgent({}, registry.snapshot());
		for (const [agent, extension] of [
			[original, "local"],
			[current, "remote"],
		] as const) {
			const prompt = describePrompt(
				[{ role: "system", content: "", timestamp: 0, sections: { banner: "Library" }, toolsAdded: [tool] }],
				agent,
			);
			expect(prompt).toMatchObject({
				sections: [{ key: "banner", extension }],
				tools: [{ name: "lookup", extension }],
			});
		}
	});

	it("serializes changes requested inside the loader and only publishes the newest revision last", async () => {
		const registry = createRegistry();
		const published: string[] = [];
		const pending: Promise<unknown>[] = [];
		let calls = 0;
		const loader = createExtensionReloader({
			registry,
			async load() {
				const revision = ++calls;
				if (revision === 1) {
					pending.push(loader.reload(), loader.reload());
					await Promise.resolve();
				}
				return [defineExtension({ name: `bundle-${revision}` })];
			},
			onReload: (result) => published.push(...result.installed),
		});
		await loader.reload();
		await Promise.all(pending);
		expect(published).toEqual(["bundle-1", "bundle-2"]);
		expect(loader.managed()).toEqual(["bundle-2"]);
		expect(
			registry
				.snapshot()
				.installed()
				.map((ext) => ext.name),
		).toEqual(["bundle-2"]);
	});

	it("continues with the queued update after rejecting an invalid batch", async () => {
		const registry = createRegistry();
		let attempt = 0;
		const loader = createExtensionReloader({
			registry,
			load: () => [defineExtension({ name: ++attempt === 1 ? " " : "repaired" })],
		});
		const broken = loader.reload();
		const repaired = loader.reload();
		await expect(broken).rejects.toThrow(/non-empty/);
		await expect(repaired).resolves.toMatchObject({ installed: ["repaired"], version: 1 });
		expect(loader.managed()).toEqual(["repaired"]);
	});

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
		const loaded = defineExtension({ name: "calendar" });
		let batch = [loaded];
		const loader = createExtensionReloader({ registry, load: () => batch });
		await expect(loader.reload()).rejects.toThrow(/calendar/);
		expect(registry.snapshot().extension("calendar")).toBe(local);
		registry.uninstall(local);
		await loader.reload();
		registry.install(local);
		expect(registry.uninstall(loaded)).toBe(false);
		expect(registry.snapshot().extension("calendar")).toBe(local);
		batch = [];
		await loader.reload();
		expect(registry.snapshot().extension("calendar")).toBe(local);
	});

	it("refreshes local helper imports on explicit reload and file edits in native Node", async () => {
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

	it("preserves a later registration's precedence across managed reloads", async () => {
		const registry = createRegistry();
		const tool = (description: string) =>
			defineTool({
				name: "lookup",
				description,
				parameters: Type.Object({}),
				async execute() {
					return { output: [] };
				},
			});
		let version = "first";
		const loader = createExtensionReloader({
			registry,
			load: () => [defineExtension({ name: "defaults", tools: [tool(version)] })],
		});
		await loader.reload();
		const project = registry.install({ name: "project", tools: [tool("project")] });
		const active = () => resolveAgent({}, registry.snapshot()).tools[0]?.description;
		expect(active()).toBe("project");
		version = "second";
		await loader.reload();
		expect(active()).toBe("project");
		expect(registry.uninstall(project)).toBe(true);
		expect(active()).toBe("second");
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

it("keeps the live extensions when a requested agent settings update is invalid", async () => {
	const registry = createRegistry();
	const runtime = createRuntime({ models: createModels(), registry });
	try {
		const original = defineAgent({ name: "author", maxTurns: 5, sections: [section("banner", () => "First")] });
		const chat = await runtime.fromAgent(original);
		const revision = defineAgent({ name: "author", maxTurns: 0, sections: [section("banner", () => "Revised")] });
		const version = registry.version();
		await expect(runtime.reloadAgent(revision, { conversations: "matching" })).rejects.toThrow(RangeError);
		expect(registry.version()).toBe(version);
		expect((await chat.agent()).extensions).toEqual(original.extensions);
		await chat.reloadAgent(revision, { preserveFields: ["maxTurns"] });
		expect(await chat.agent()).toMatchObject({ maxTurns: 5, extensions: revision.extensions });
	} finally {
		await runtime.close();
	}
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

it("does not publish queued loads after the watcher closes", async () => {
	const folder = mkdtempSync(join(tmpdir(), "tome-watch-close-"));
	tempDirs.push(folder);
	const entry = join(folder, "entry.mjs");
	writeFileSync(entry, 'export default {name:"first"}');
	const notices: string[] = [];
	const registry = createRegistry();
	const watcher = await watchExtensionModules({
		registry,
		paths: [entry],
		onReload: (result) => notices.push(...result.installed),
	});
	writeFileSync(entry, 'export default {name:"late"}');
	const loading = watcher.reload();
	const queued = watcher.reload();
	watcher.close();
	watcher.close();
	const outcomes = await Promise.allSettled([loading, queued, watcher.reload()]);
	expect(outcomes.map((result) => result.status)).toEqual(["rejected", "rejected", "rejected"]);
	expect(notices).toEqual(["first"]);
	expect(watcher.managed()).toEqual(["first"]);
	expect(
		registry
			.snapshot()
			.installed()
			.map((ext) => ext.name),
	).toEqual(["first"]);
});

it("tracks directory changes when a module switches helpers", async () => {
	const folder = mkdtempSync(join(tmpdir(), "tome-watch-folder-"));
	tempDirs.push(folder);
	const helper = mkdtempSync(join(folder, "helper-"));
	const path = join(folder, "entry.mjs");
	writeFileSync(join(helper, "helper.mjs"), 'export default {name:"nested"}');
	writeFileSync(path, `export { default } from "./${helper.slice(folder.length + 1)}/helper.mjs"`);
	const registry = createRegistry();
	const watcher = await watchExtensionModules({ registry, paths: [path], debounceMs: 50 });
	try {
		expect(watcher.managed()).toEqual(["nested"]);
		writeFileSync(path, 'export default {name:"main"}');
		await watcher.reload();
		expect(watcher.managed()).toEqual(["main"]);
		rmSync(helper, { recursive: true, force: true });
		await watcher.reload();
		expect(
			registry
				.snapshot()
				.installed()
				.map((ext) => ext.name),
		).toEqual(["main"]);
	} finally {
		watcher.close();
	}
});

it("keeps the previous generation after duplicate sections or duplicate replacements", () => {
	const registry = createRegistry([defineExtension({ name: "original" })]);
	const replacement = defineExtension({ name: "new" });
	const prompt = section("rules", () => "ok");
	const before = registry.snapshot();
	expect(() => registry.install({ name: "new", sections: [prompt, prompt] })).toThrow(/two sections/);
	expect(() => registry.reload([replacement, replacement], { replaceAll: true })).toThrow(/Duplicate extension/);
	expect(registry.snapshot()).toBe(before);
	expect(registry.version()).toBe(0);
});

it("does not publish a generation when shutdown interrupts loading", async () => {
	const started = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	const errors: unknown[] = [];
	const stop = new AbortController();
	const registry = createRegistry();
	const loader = createExtensionReloader({
		registry,
		signal: stop.signal,
		onError: (error) => errors.push(error),
		load: async () => {
			started.resolve();
			await finish.promise;
			return [defineExtension({ name: "late" })];
		},
	});
	const first = loader.reload();
	await started.promise;
	const pending = Promise.allSettled([first, loader.reload()]);
	let settled = false;
	void pending.then(() => {
		settled = true;
	});
	stop.abort(new Error("Stopping"));
	await new Promise((resolve) => setImmediate(resolve));
	const stoppedBeforeLoadFinished = settled;
	finish.resolve();
	expect(await pending).toEqual([
		{ status: "rejected", reason: stop.signal.reason },
		{ status: "rejected", reason: stop.signal.reason },
	]);
	expect(stoppedBeforeLoadFinished).toBe(true);
	expect(registry.version()).toBe(0);
	expect(errors).toEqual([]);
});

it.each([-1, NaN, 1.5, 2 ** 31])("rejects an invalid watcher debounce delay %s", async (debounceMs) => {
	await expect(watchExtensionModules({ registry: createRegistry(), paths: [], debounceMs })).rejects.toThrow(
		/debounceMs/,
	);
});

it.skipIf(process.platform === "win32")("reports unreadable files during the startup version check", async () => {
	const dir = mkdtempSync(join(tmpdir(), "tome-watch-moved-"));
	tempDirs.push(dir);
	const path = join(dir, "entry.mjs");
	writeFileSync(path, 'export default {name:"first"}');
	const failed = Promise.withResolvers<unknown>();
	const watcher = await watchExtensionModules({
		registry: createRegistry(),
		paths: [path],
		debounceMs: 2000,
		onError: failed.resolve,
	});
	try {
		rmSync(path);
		symlinkSync(path, path);
		expect(await failed.promise).toMatchObject({ code: "ELOOP" });
		expect(watcher.managed()).toEqual(["first"]);
	} finally {
		watcher.close();
	}
});

it("keeps observing the active directory after a build replaces it at the same path", async () => {
	const dir = mkdtempSync(join(tmpdir(), "tome-watch-build-"));
	tempDirs.push(dir);
	const current = join(dir, "current");
	const main = join(current, "extension.mjs");
	const build = (name: string) => writeFileSync(main, `export default {name:"${name}"}`);
	mkdirSync(current);
	build("one");
	const watcher = await watchExtensionModules({ registry: createRegistry(), paths: [main], debounceMs: 15 });
	try {
		renameSync(current, join(dir, "retired"));
		mkdirSync(current);
		build("two");
		await watcher.reload();
		expect(watcher.managed()).toEqual(["two"]);
		await new Promise((resolve) => setTimeout(resolve, 350));
		build("three");
		await expect.poll(() => watcher.managed(), { timeout: 2200 }).toEqual(["three"]);
	} finally {
		watcher.close();
	}
});

it("prevents a nested write from publishing during validation and accepts later retries", () => {
	const registry = createRegistry([{ name: "original" }]);
	const before = registry.snapshot();
	const stop = registry.beforeChange?.((next) => {
		if (next.extension("draft")) registry.uninstall("original");
	});
	expect(() => registry.install({ name: "draft" })).toThrow(/validat/i);
	expect(registry.snapshot()).toBe(before);
	expect(registry.version()).toBe(0);
	stop?.();
	registry.install({ name: "repaired" });
	expect(registry.version()).toBe(1);
});

it.each([
	'{"tools":[{"name":"lookup"}]}',
	'{"sections":[{"key":"welcome","render":false}]}',
	'{"wraps":[{"kind":"tool","tool":"lookup"}]}',
	'{"wraps":[{"kind":"section","section":"welcome","wrap":false}]}',
	'{"hooks":{"beforeTool":false}}',
])("keeps working extensions when a loaded module omits a callable contribution %s", async (json) => {
	const registry = createRegistry();
	let candidate = {};
	const loader = createExtensionReloader({
		registry,
		load: () => [{ name: "inventory", ...candidate }],
	});
	await loader.reload();
	const before = registry.snapshot();
	candidate = JSON.parse(json);
	await expect(loader.reload()).rejects.toThrow(/tool|section|wrapper|hook/i);
	expect(registry.snapshot()).toBe(before);
	expect(registry.version()).toBe(1);
});

it.each(["broken", "missing", "unbuilt"])("recovers when only a new %s helper is repaired", async (state) => {
	const folder = mkdtempSync(join(tmpdir(), "tome-watch-repair-"));
	tempDirs.push(folder);
	const entry = join(folder, "entry.mjs");
	const helper = join(folder, "parts", "helper.mjs");
	if (state !== "unbuilt") mkdirSync(join(folder, "parts"));
	writeFileSync(entry, 'export default {name:"original"}');
	if (state === "broken") writeFileSync(helper, "export default {");
	const errors: unknown[] = [];
	const watcher = await native.watchExtensionModules({
		registry: createRegistry(),
		paths: [entry],
		debounceMs: 15,
		onError: (error) => errors.push(error),
	});
	try {
		await new Promise((resolve) => setTimeout(resolve, 350));
		writeFileSync(entry, 'export {default} from "./parts/helper.mjs"');
		await expect.poll(() => errors.length).toBeGreaterThan(0);
		expect(watcher.managed()).toEqual(["original"]);
		if (state === "unbuilt") mkdirSync(join(folder, "parts"));
		writeFileSync(helper, 'export default {name:"repaired"}');
		await expect.poll(() => watcher.managed(), { timeout: 1800 }).toEqual(["repaired"]);
	} finally {
		watcher.close();
	}
});

it("refuses an asynchronous validator before publishing the batch", () => {
	const registry = createRegistry([{ name: "current" }]);
	const before = registry.snapshot();
	const validation = Promise.withResolvers<void>();
	registry.beforeChange?.(() => validation.promise);
	try {
		expect(() => registry.install({ name: "pending" })).toThrow(/synchronous/i);
		expect(registry.snapshot()).toBe(before);
		expect(registry.version()).toBe(0);
	} finally {
		validation.reject(new Error("Rejected after the batch was refused"));
	}
});
