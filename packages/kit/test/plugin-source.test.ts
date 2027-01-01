import fs, { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import type { ModuleAction } from "@tome/kit/protocol";
import { applyModule, restoreModule, ModuleSource, ModuleSourceChanged } from "@tome/kit/plugins/node";
import { RevisionStore, type ModuleSelection } from "@tome/kit/host";

function paths() {
	const root = fs.realpathSync.native(mkdtempSync(join(tmpdir(), "app-source-")));
	onTestFinished(() => rmSync(root, { recursive: true, force: true }));
	const write = (file: string, source: string) => writeFileSync(join(root, file), source);
	return { root, write, entry: join(root, "entry.ts") };
}
it("prepares, verifies and restores a source graph independently of any application", async () => {
	const { root, entry, write } = paths();
	const store = new RevisionStore(root);
	const source = new ModuleSource(entry);
	expect(await source.inspect()).toEqual({});
	write("entry.ts", 'import { answer } from "./answer.ts"; export default {answer}; throw Error("do not run");');
	expect(await source.inspect()).toHaveProperty("buildError");
	write("answer.ts", "export const answer:number = 1;");
	const { sourceRevision } = await source.inspect();
	if (!sourceRevision) throw Error("No source version");
	const { source: code, build } = await source.read(sourceRevision);
	expect(build?.files).toHaveLength(2);
	if (!build) throw Error("No reusable inputs");
	const hash = store.stage(sourceRevision, code);
	expect(hash).toBe(sourceRevision);
	const path = store.file(sourceRevision, hash);
	const saved = new ModuleSource(entry);
	saved.restore(path, build);
	expect((await saved.read(hash)).source).toBe(readFileSync(path, "utf8"));
	write("answer.ts", "export const answer:number = 2;");
	await expect(saved.read(hash)).rejects.toThrow(ModuleSourceChanged);
	const next = await saved.inspect();
	expect(next.sourceRevision).not.toBe(hash);
	write("package.json", '{"type":"module"}');
	expect((await saved.read()).build?.context).not.toBe(build.context);
	rmSync(join(root, "answer.ts"));
	expect(await saved.inspect()).toHaveProperty("buildError");
});
it("maps host imports explicitly without running candidates or caching package resolution", async () => {
	const { root, entry, write } = paths();
	write("local.ts", "export const who = 'a private app'");
	write("entry.ts", 'export {who as default} from "app-api";');
	const src = new ModuleSource(entry, { imports: { "app-api": join(root, "local.ts") } });
	const prepared = await src.read();
	expect(prepared.source).toContain("a private app");
	expect(prepared.build).toBeUndefined();
	write("entry.ts", 'import "./bad.bin";');
	write("bad.bin", "bytes");
	await expect(src.read()).rejects.toThrow(/unsupported/i);
});
it("keeps reviewed self-contained JavaScript intact and refuses changed bytes", async () => {
	const { root, write } = paths();
	const mod = new ModuleSource(join(root, "feature.mjs"));
	write("feature.mjs", "const x = 1");
	const { sourceRevision } = await mod.inspect();
	expect(await mod.inspect()).toEqual({ sourceRevision });
	expect((await mod.read(sourceRevision)).source).toBe("const x = 1");
	write("feature.mjs", "const x = 2");
	await expect(mod.read(sourceRevision)).rejects.toThrow(ModuleSourceChanged);
});

it("publishes only approved module selections and can restore a known version after reopening", async () => {
	const { root, entry, write } = paths();
	const id = "1".repeat(64);
	const store = new RevisionStore(root);
	const source = new ModuleSource(entry);
	let current: ModuleSelection = { enabled: false };
	let rejected = false;
	const change = async (action: ModuleAction, sourceRevision?: string, lastChange?: number) => {
		const previous = current;
		const actual = await applyModule(
			{ id, action, ...(sourceRevision && { sourceRevision }), ...(lastChange !== undefined && { lastChange }) },
			{
				store,
				source,
				current,
				async prepare(next) {
					if (next.enabled && next.hash) store.verify(store.file(id, next.hash), next.hash);
				},
				async activate(next, publish) {
					if (rejected) throw Error("worker unavailable");
					publish();
					current = next;
				},
			},
		);
		expect(actual).toBe(current);
		return previous;
	};
	write("entry.ts", "export default 1");
	const first = (await source.inspect()).sourceRevision;
	await expect(change("install")).rejects.toThrow(ModuleSourceChanged);
	await change("install", first);
	await expect(change("install", first)).rejects.toThrow(ModuleSourceChanged);
	await expect(change("remove", undefined, 0)).rejects.toThrow(ModuleSourceChanged);
	expect(current.hash).toBe(first);
	const saved = await change("enable");
	expect(current).toBe(saved);
	write("entry.ts", "export default 2");
	const second = (await source.inspect()).sourceRevision;
	rejected = true;
	await expect(change("update", second)).rejects.toThrow("worker unavailable");
	expect(store.read(id)?.hash).toBe(first);
	rejected = false;
	await change("update", second);
	await expect(change("rollback", second)).rejects.toThrow(ModuleSourceChanged);
	await change("disable");
	await change("rollback", first);
	await change("enable");
	current = restoreModule(new RevisionStore(root), id, new ModuleSource(entry));
	expect(current.hash).toBe(first);
	expect(current.previous?.hash).toBe(second);
	expect(current.history?.map((row) => row.outcome)).toEqual([
		"failed",
		"applied",
		"failed",
		"applied",
		"applied",
		"applied",
		"applied",
	]);
	await change("remove");
	expect(store.read(id)).toMatchObject({ enabled: false });
	expect(store.read(id)?.hash).toBeUndefined();
});

it("binds dependency requirements to their reviewed bytes through update, rollback and reopen", async () => {
	const { root, entry, write } = paths();
	const id = "1".repeat(64),
		store = new RevisionStore(root),
		source = new ModuleSource(entry);
	let current: ModuleSelection = { enabled: false };
	const release = { version: "1.8.1", requires: [{ id: "2".repeat(64), name: "mail", minimumVersion: "1.2.3" }] };
	async function change(action: "install" | "update" | "rollback", revision: string) {
		current = await applyModule(
			{ id, action, sourceRevision: revision },
			{
				store,
				source,
				current,
				async prepare(item) {
					if (action === "install") item.release = release;
				},
				async activate(_, publish) {
					publish();
				},
			},
		);
	}
	write("entry.ts", "export default 1");
	const first = (await source.inspect()).sourceRevision;
	if (!first) throw Error("missing first revision");
	await change("install", first);
	write("entry.ts", "export default 2");
	const next = (await source.inspect()).sourceRevision;
	if (!next) throw Error("missing second revision");
	await change("update", next);
	expect(current.previous?.release).toEqual(release);
	expect(current.release).toBeUndefined();
	await change("rollback", first);
	expect(restoreModule(new RevisionStore(root), id, new ModuleSource(entry)).release).toEqual(release);
	await change("rollback", next);
	expect(store.read(id)?.release).toBeUndefined();
});

it("refuses simultaneous or late selection and releases an unpublished build", async () => {
	const { root, entry, write } = paths();
	const id = "2".repeat(64);
	const store = new RevisionStore(root);
	const source = new ModuleSource(entry);
	const current = { enabled: false };
	write("entry.ts", "export default 1");
	const command = { id, action: "install", ...(await source.inspect()) } as const;
	let late: (() => void) | undefined;
	const started = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	const change = () =>
		applyModule(command, {
			store,
			source,
			current,
			async activate(_next, commit) {
				late = commit;
				started.resolve();
				await finish.promise;
			},
		});
	const running = change();
	await started.promise;
	expect(() => restoreModule(store, id, source)).toThrow(ModuleSourceChanged);
	await expect(change()).rejects.toThrow(ModuleSourceChanged);
	finish.resolve();
	await expect(running).rejects.toThrow(/not published/);
	expect(late).toThrow(/expired/);
	expect(store.read(id)?.enabled).toBe(false);
});

it("refuses the first build when the entry changes between loading and publishing", async () => {
	const { write, entry } = paths();
	write("entry.ts", "export default 1");
	const source = new ModuleSource(entry);
	const target = fs.realpathSync.native(entry);
	const read = fs.readFileSync;
	const edit = vi.spyOn(fs, "readFileSync").mockImplementation((file, options) => {
		const contents = read(file, options);
		if (file === target && contents === "export default 1") write("entry.ts", "export default 2");
		return contents;
	});
	try {
		syncBuiltinESMExports();
		await expect(source.read()).rejects.toThrow(ModuleSourceChanged);
	} finally {
		edit.mockRestore();
		syncBuiltinESMExports();
	}
	expect((await source.read()).source).toContain("= 2");
});
it("reserves the selection before calling an application check and releases it on denial", async () => {
	const { write, root } = paths();
	const id = "3".repeat(64);
	const store = new RevisionStore(root);
	const source = new ModuleSource(join(root, "entry.mjs"));
	write("entry.mjs", "export default 1");
	const current = { enabled: false };
	const command = { id, action: "install" } as const;
	const activate = async (_: ModuleSelection, save: () => void) => save();
	let pending: Promise<ModuleSelection> | undefined;
	const other = () => applyModule(command, { store, source, current, activate });
	await expect(
		applyModule(command, {
			store,
			source,
			current,
			activate,
			check() {
				pending = other();
				throw new Error("no access");
			},
		}),
	).rejects.toThrow("no access");
	await expect(pending).rejects.toThrow(ModuleSourceChanged);
	expect(store.read(id)).toBeUndefined();
	expect((await other()).enabled).toBe(true);
	await expect(other()).rejects.toThrow(ModuleSourceChanged);
});
it("retains the previous selection when the caller loses access at commit", async () => {
	const { write, root } = paths();
	const id = "4".repeat(64);
	const store = new RevisionStore(root);
	const source = new ModuleSource(join(root, "entry.mjs"));
	write("entry.mjs", "export default 1");
	const current: ModuleSelection = { enabled: false };
	const activate = async (_: ModuleSelection, save: () => void) => save();
	await expect(applyModule({ id, action: "enable" }, { store, source, current, activate })).rejects.toThrow("Install");
	let allowed = true;
	await expect(
		applyModule(
			{ id, action: "install" },
			{
				store,
				source,
				current,
				async activate(_, save) {
					allowed = false;
					save();
				},
				check() {
					if (!allowed) throw Error("revoked");
				},
			},
		),
	).rejects.toThrow("revoked");
	expect(store.read(id)?.enabled).toBe(false);
	const installed = await applyModule({ id, action: "install" }, { store, source, current, activate });
	expect(installed.history?.map((row) => row.outcome)).toEqual(["failed", "failed", "applied"]);
});

it("reports a failed history write without masking the original rejection", async () => {
	const { root, entry } = paths();
	const store = new RevisionStore(root);
	const source = new ModuleSource(entry);
	const id = "6".repeat(64);
	const activate = vi.fn(async () => {});
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	onTestFinished(() => warning.mockRestore());
	const persist = vi.spyOn(store, "publish").mockImplementation(() => {
		throw new Error("disk full");
	});
	const command: { id: string; action: ModuleAction } = { id, action: "install" };
	// A caller without a type checker can send a bad action.
	Object.assign(command, { action: "discard" });
	await expect(applyModule(command, { source, store, current: { enabled: false }, activate })).rejects.toThrow(
		/Unknown module action/,
	);
	expect(activate).not.toHaveBeenCalled();
	expect(store.read(id)).toBeUndefined();
	expect(persist).toHaveBeenCalledOnce();
	expect(warning).toHaveBeenCalledWith(expect.stringContaining("disk full"));
});

it.each(["selection", "enabled", "contents"] as const)(
	"keeps the last published file if %s changes before handoff",
	async (kind) => {
		const { write, root } = paths();
		const id = "6".repeat(64);
		const store = new RevisionStore(root);
		const source = new ModuleSource(join(root, "work.mjs"));
		write("work.mjs", "export default 1");
		const initial: ModuleSelection = { enabled: false };
		const current = await applyModule(
			{ id, action: "install" },
			{ store, source, current: initial, activate: async (_, save) => save() },
		);
		write("work.mjs", "export default 2");
		const activate = vi.fn(async (candidate: ModuleSelection, save: () => void) => {
			if (kind === "enabled") candidate.enabled = false;
			if (kind === "contents" && candidate.hash) writeFileSync(store.file(id, candidate.hash), "export default 3");
			save();
		});
		await expect(
			applyModule(
				{ id, action: "update" },
				{
					store,
					source,
					current,
					async prepare(candidate) {
						if (kind === "selection") delete candidate.hash;
					},
					activate,
				},
			),
		).rejects.toThrow(/changed/);
		if (kind === "selection") expect(activate).not.toHaveBeenCalled();
		expect(store.read(id)).toMatchObject({ enabled: true, hash: current.hash });
		expect(store.read(id)?.history?.at(-1)?.outcome).toBe("failed");
		expect(restoreModule(store, id, source).hash).toBe(current.hash);
	},
);

it("binds the build cache to its entry file and host import configuration", async () => {
	const { root, entry, write } = paths();
	write("entry.ts", 'import value from "./value.ts";export default value');
	write("value.ts", 'export default "initial"');
	write("other.ts", 'export default "replacement"');
	const src = new ModuleSource(entry);
	const { source, build } = await src.read();
	if (!build) throw Error("Expected reusable build");
	write("saved.mjs", source);
	const other = join(root, "other.ts");
	for (const candidate of [new ModuleSource(other), new ModuleSource(entry, { imports: { "./value.ts": other } })]) {
		candidate.restore(join(root, "saved.mjs"), build);
		const fresh = await candidate.read();
		expect(fresh.source).toContain("replacement");
		expect(fresh.source).not.toContain("initial");
	}
});

it("rejects directories and rebuilds missing or mismatched precompiled source", async () => {
	const { root, entry, write } = paths();
	fs.mkdirSync(join(root, "dir.mjs"));
	const directory = new ModuleSource(join(root, "dir.mjs"));
	expect(await directory.inspect()).toEqual({});
	await expect(directory.read()).rejects.toThrow("Expected an extension file");
	write("entry.ts", 'import { readFile } from "node:fs"; export default readFile;');
	const { source, build } = await new ModuleSource(entry).read();
	if (!build) throw Error("Expected direct files");
	const saved = join(root, "prebuilt.mjs");
	write("prebuilt.mjs", "broken");
	for (const cached of [build, { ...build, directFiles: false }]) {
		const reloaded = new ModuleSource(entry);
		reloaded.restore(saved, cached);
		expect((await reloaded.read(build.hash)).source).toBe(source);
	}
});
it("discards an invalid compiler response and bounds unknown errors", async () => {
	const { entry, write } = paths();
	write("entry.ts", "export default 1;");
	const build = vi
		.fn()
		.mockResolvedValueOnce({ outputFiles: [] })
		.mockResolvedValueOnce({ outputFiles: [{}, {}] })
		.mockRejectedValueOnce("invalid compiler");
	vi.doMock("esbuild", () => ({ version: "test", build }));
	try {
		const src = new ModuleSource(entry);
		for (let attempt = 0; attempt < 2; attempt++) await expect(src.read()).rejects.toThrow(/one self-contained/);
		expect(await src.inspect()).toEqual({ buildError: "Build failed." });
	} finally {
		vi.doUnmock("esbuild");
	}
});
it("tracks versions across rollback, validation failure and a throw after publication", async () => {
	const { root, write } = paths();
	const id = "e".repeat(64);
	const source = new ModuleSource(join(root, "entry.mjs"));
	const store = new RevisionStore(root);
	let current = restoreModule(store, id, source);
	expect(current).toEqual({ enabled: false });
	const prepare = async (item: ModuleSelection) => {
		item.version = "one";
	};
	const activate = async (_: ModuleSelection, publish: () => void) => publish();
	write("entry.mjs", "export default 1");
	const first = await applyModule(
		{ id, action: "install", lastChange: 0 },
		{ source, store, current, prepare, activate },
	);
	if (!first.hash) throw Error("Missing first revision");
	write("entry.mjs", "export default 2");
	current = await applyModule(
		{ id, action: "update" },
		{
			source,
			store,
			current: first,
			activate,
			prepare: async (item) => {
				item.version = "two";
			},
		},
	);
	expect(current.previous).toEqual({ version: "one", hash: first.hash });
	const command = { id, action: "rollback", sourceRevision: first.hash } as const;
	await expect(
		applyModule(command, {
			source,
			store,
			current,
			activate: async () => {
				throw Error("busy");
			},
		}),
	).rejects.toThrow("busy");
	expect(store.read(id)?.history?.at(-1)).toMatchObject({ outcome: "failed", version: "one" });
	await expect(
		applyModule(command, {
			source,
			store,
			current,
			activate: async (_, publish) => {
				publish();
				throw Error("post-commit");
			},
		}),
	).rejects.toThrow("post-commit");
	const applied = restoreModule(store, id, source);
	expect(applied).toMatchObject({ hash: first.hash, version: "one", previous: { version: "two" } });
	expect(applied.history?.map((row) => row.outcome)).toEqual(["applied", "applied", "failed", "applied"]);
	store.verify(store.file(id, first.hash), first.hash);
});

it("checks the whole staged source graph even when the entry is already JavaScript", async () => {
	const { root, write } = paths();
	const folder = join(root, "staged");
	fs.mkdirSync(folder);
	const file = join(folder, "plugin.mjs");
	write("outside.mjs", "export default 'different package';");
	write("staged/plugin.mjs", "export {default} from '../outside.mjs';");
	const staged = new ModuleSource(file, { root: folder });
	expect(staged.bundled).toBe(true);
	expect(new ModuleSource(file).bundled).toBe(false);
	await expect(staged.read()).rejects.toThrow("outside its staged directory");
	write(
		"staged/plugin.mjs",
		"try { require('optional-dependency'); } catch (error) { console.log(error); } export default 1;",
	);
	await expect(staged.read()).rejects.toThrow("Bundle every dependency");
	write("staged/helper.mjs", "export default 'embedded';");
	write("staged/plugin.mjs", "export {default} from './helper.mjs';");
	const { source, build } = await staged.read();
	expect(source).toContain("embedded");
	expect(build?.files).toHaveLength(2);
});
