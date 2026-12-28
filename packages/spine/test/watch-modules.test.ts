import fs, { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire, registerHooks, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { definePlugin, PluginHost } from "@tome/spine";
import { loadModule, watchModules } from "@tome/spine/plugins/node";

const native: typeof import("../src/host/watch-modules.ts") = createRequire(import.meta.url)(
	"../src/host/watch-modules.ts",
);

function source() {
	const folder = fs.realpathSync.native(mkdtempSync(join(tmpdir(), "tome-modules-")));
	const main = join(folder, "panel.mjs");
	const helper = join(folder, "labels.mjs");
	writeFileSync(main, 'import { title } from "./labels.mjs"; export default () => title');
	writeFileSync(helper, 'export const title = "First"');
	onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
	return { main, helper };
}

function readTitle(_path: string, exports: Readonly<Record<string, unknown>>) {
	if (typeof exports.default !== "function") throw new Error("Expected a title factory");
	const title: unknown = exports.default();
	if (typeof title !== "string") throw new Error("Expected a title");
	return title;
}

it("runs a standalone service, observes its imports and preserves the active version through a failed update", async () => {
	const { main, helper } = source();
	const panel = (title: string) =>
		definePlugin<void, string>({
			name: "panel",
			version: "1",
			reload: "live",
			start: () => ({ handle: (text) => text === title }),
		});
	const host = new PluginHost([panel("Empty")]);
	await host.start();
	const failed = Promise.withResolvers<unknown>();

	const files = await native.watchModules({
		paths: [main],
		read: readTitle,
		debounceMs: 15,
		onError: failed.resolve,
		async apply([title]) {
			if (!title) throw new Error("Missing title");
			await host.reload(panel(title));
		},
	});
	try {
		expect(await host.handle("First")).toBe(true);
		writeFileSync(helper, "export const title = false");
		await expect(failed.promise).resolves.toMatchObject({ message: "Expected a title" });
		expect(await host.handle("First")).toBe(true);
		writeFileSync(helper, 'export const title = "Repaired"');
		await expect.poll(() => host.handle("Repaired"), { timeout: 4000 }).toBe(true);
		expect(await host.handle("First")).toBe(false);
		expect(await native.loadModule(main, readTitle)).toBe("Repaired");
	} finally {
		files.close();
		await host.close();
	}
	await expect(files.reload()).rejects.toThrow(/closed/i);
});

it("coalesces overlapping edits and never applies a partial set after closing", async () => {
	const { main } = source();
	const block = Promise.withResolvers<void>(),
		started = Promise.withResolvers<void>();
	let paused = false;
	const apply = vi.fn((titles: readonly string[]) => titles.join());
	const files = await watchModules({
		paths: [main, main],
		async read(path, exports) {
			if (paused) {
				started.resolve();
				await block.promise;
			}
			return readTitle(path, exports);
		},
		apply,
	});
	try {
		const next = files.reload();
		const again = files.reload();
		expect(files.reload()).toBe(again);
		await expect(next).resolves.toBe("First,First");
		await expect(again).resolves.toBe("First,First");
		paused = true;
		const unfinished = files.reload();
		await started.promise;
		files.close();
		await expect(unfinished).rejects.toThrow(/closed/i);
		expect(apply).toHaveBeenCalledTimes(3);
	} finally {
		block.resolve();
		files.close();
	}
});

it("stops a pending initial import on cancellation without publishing", async () => {
	const { main } = source();
	const stop = new AbortController();
	const apply = vi.fn();
	await expect(
		watchModules({
			paths: [main],
			signal: stop.signal,
			read: async () => {
				stop.abort(new Error("Shutting down"));
				return "late";
			},
			apply,
		}),
	).rejects.toThrow("Shutting down");
	expect(apply).not.toHaveBeenCalled();
});

it("loads a reviewed file without forcing a fresh import and skips cancelled requests", async () => {
	const { main } = source();
	const read = vi.fn(readTitle);
	await expect(loadModule(main, read, { cacheBust: false })).resolves.toBe("First");
	await expect(loadModule(main, read, { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: "AbortError" });
	expect(read).toHaveBeenCalledOnce();
});

it("does not invoke the export reader when an import resolves after the request ends", async () => {
	const { main } = source();
	const stop = new AbortController();
	const read = vi.fn(readTitle);
	const loading = loadModule(main, read, { cacheBust: false, signal: stop.signal });
	stop.abort();
	await expect(loading).rejects.toMatchObject({ name: "AbortError" });
	await loadModule(main, readTitle, { cacheBust: false });
	expect(read).not.toHaveBeenCalled();
});

it("rechecks the input after startup and follows a missing directory through repair and removal", async () => {
	const { main, helper } = source();
	const folder = join(dirname(main), "new");
	const settled: string[] = [];
	const errors: unknown[] = [];
	const next = 'export default () => "new helper"';
	const watcher = await native.watchModules({
		paths: [main],
		read: readTitle,
		debounceMs: 10,
		onError: (e) => errors.push(e),
		apply([title]) {
			if (!title) throw Error("No title");
			settled.push(title);
			if (settled.length === 1) writeFileSync(helper, 'export const title = "Saved during startup"');
		},
	});
	try {
		await expect.poll(() => settled.at(-1), { timeout: 4000 }).toBe("Saved during startup");
		writeFileSync(main, 'export {default} from "./new/title.mjs";');
		await expect.poll(() => errors.length, { timeout: 4000 }).toBeGreaterThan(0);
		mkdirSync(folder);
		writeFileSync(join(folder, "title.mjs"), next);
		await expect.poll(() => settled.at(-1), { timeout: 4000 }).toBe("new helper");
		writeFileSync(main, 'export default () => "standalone";');
		await expect.poll(() => settled.at(-1), { timeout: 4000 }).toBe("standalone");
		rmSync(folder, { recursive: true });
		await expect(watcher.reload()).resolves.toBeUndefined();
	} finally {
		watcher.close();
	}
});

it("follows redirected local imports and leaves package and virtual imports under their resolver's control", async () => {
	const { main, helper } = source();
	mkdirSync(join(dirname(main), "node_modules"));
	writeFileSync(
		join(dirname(main), "node_modules", "third.mjs"),
		'export const suffix=import.meta.url.includes("tome_reload")?"bad":"ok"',
	);
	writeFileSync(
		main,
		`import {title} from "./requested.mjs";import {title as other} from "./labels.mjs";import {suffix} from "./node_modules/third.mjs";import {symbol} from "./inline.mjs";export default ()=>title+symbol+other+suffix;`,
	);
	const redirect = registerHooks({
		resolve(specifier, ctx, next) {
			if (specifier === "./inline.mjs")
				return { url: 'data:text/javascript,export const symbol = "+";', shortCircuit: true };
			return next(specifier === "./requested.mjs" ? "./labels.mjs" : specifier, ctx);
		},
	});
	try {
		let value = "";
		const files = await native.watchModules({
			paths: [main],
			read: readTitle,
			debounceMs: 10,
			apply: ([title]) => {
				value = title ?? "";
			},
		});
		try {
			expect(value).toBe("First+Firstok");
			writeFileSync(helper, 'export const title = "Replaced";');
			await expect.poll(() => value, { timeout: 4000 }).toBe("Replaced+Replacedok");
		} finally {
			files.close();
		}
	} finally {
		redirect.deregister();
	}
});

it("ignores stale events during and after a reload and cancels queued edits at shutdown", async () => {
	const { main } = source();
	const watch = vi.spyOn(fs, "watch");
	const started = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	const apply = vi.fn(async ([title]: readonly string[]) => {
		if (title === "Updating") {
			started.resolve();
			await finish.promise;
		}
	});
	try {
		syncBuiltinESMExports();
		const options = { paths: [main], read: readTitle, apply };
		await expect(native.watchModules({ ...options, debounceMs: -1 })).rejects.toThrow("debounceMs");
		const files = await native.watchModules({ ...options, debounceMs: 0 });
		try {
			const handle = watch.mock.results.find((result) => result.type === "return")?.value;
			if (!handle) throw Error("Missing watcher");
			handle.emit("change", "rename", "unrelated");
			// Some systems report file creation again after the first import.
			handle.emit("change", "rename", "panel.mjs");
			handle.emit("change", "change", null);
			await new Promise((resolve) => setTimeout(resolve, 20));
			expect(apply).toHaveBeenCalledOnce();
			writeFileSync(main, 'export default () => "Updating"');
			const loading = files.reload();
			await started.promise;
			handle.emit("change", "change", "panel.mjs");
			await new Promise((resolve) => setTimeout(resolve, 20));
			finish.resolve();
			await loading;
			// An explicit reload is a barrier behind any queued publication.
			await files.reload();
			expect(apply.mock.calls.map(([titles]) => titles)).toEqual([["First"], ["Updating"], ["Updating"]]);
			writeFileSync(main, 'export default () => "Queued"');
			handle.emit("change", "change", "panel.mjs");
			handle.emit("change", "change", "panel.mjs");
			files.close();
			handle.emit("change", "rename", "panel.mjs");
			await new Promise((resolve) => setTimeout(resolve, 20));
			expect(apply).toHaveBeenCalledTimes(3);
		} finally {
			finish.resolve();
			files.close();
		}
	} finally {
		watch.mockRestore();
		syncBuiltinESMExports();
	}
});

it("reports an unreadable file during the startup check and keeps following repairs", async () => {
	const { main } = source();
	const failed = Promise.withResolvers<unknown>();
	const files = await native.watchModules({
		paths: [main],
		read: readTitle,
		apply: ([title]) => title,
		onError: failed.resolve,
	});
	const stat = fs.statSync;
	const blocked = Error("File access changed");
	const spy = vi.spyOn(fs, "statSync").mockImplementation((file, options) => {
		if (file === main) throw blocked;
		return stat(file, options);
	});
	try {
		syncBuiltinESMExports();
		await expect(failed.promise).resolves.toBe(blocked);
	} finally {
		spy.mockRestore();
		syncBuiltinESMExports();
		files.close();
	}
});
