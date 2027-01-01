import { existsSync, fsyncSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { RevisionStore, type ModuleSelection } from "@tome/kit/host";
import { ModulePackages } from "@tome/kit/plugins/node";
import { packageDirectory, packageRepository } from "./support/package-fixtures.ts";
import { expect, it, onTestFinished, vi } from "vitest";

vi.mock("node:fs", async (original) => {
	const fs = await original<typeof import("node:fs")>();
	return { ...fs, fsyncSync: vi.fn(fs.fsyncSync) };
});

function revisions() {
	const root = mkdtempSync(join(tmpdir(), "tome-history-"));
	onTestFinished(() => rmSync(root, { recursive: true, force: true }));
	return { root, id: "a".repeat(64), store: new RevisionStore(root) };
}

function watchWarnings() {
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	onTestFinished(() => warning.mockRestore());
	return warning;
}

it.skipIf(process.platform === "win32")(
	"keeps the committed package and warns if syncing the journal directory fails after removal",
	async () => {
		const data = await packageDirectory();
		const { repo, commit } = await packageRepository();
		const store = new ModulePackages(data);
		const group = await store.stageGroup({ kind: "git", repository: repo, commit });
		const warning = watchWarnings();
		const journal = join(data, "modules", "packages", "pending-install.json");
		const actual = (await vi.importActual<typeof import("node:fs")>("node:fs")).fsyncSync;
		onTestFinished(() => {
			vi.mocked(fsyncSync).mockImplementation(actual);
		});
		store.acceptGroup(group, () => {
			vi.mocked(fsyncSync).mockImplementation((fd) => {
				if (!existsSync(journal)) throw new Error("Disk disconnected");
				actual(fd);
			});
		});
		expect(warning).toHaveBeenCalledWith(expect.stringMatching(/sync.*package group.*Disk disconnected/i));
		expect(new ModulePackages(data).list().map((o) => o.review)).toEqual(group);
	},
);

it("rejects an enabled module whose saved revision is missing", () => {
	const { root, id } = revisions();
	mkdirSync(join(root, "modules"));
	writeFileSync(join(root, "modules", `${id}.json`), '{"enabled":true}');
	expect(() => new RevisionStore(root).read(id)).toThrow("Missing installed extension revision");
});

it("rejects a broken selection before it can replace the last working module", () => {
	const { root, id, store } = revisions();
	const hash = store.stage(id, "active");
	const event = { action: "install", outcome: "applied", revision: hash } as const;
	store.publish(id, { enabled: true, hash }, event);
	const build = { hash, files: [{ path: "index.ts", hash }] };
	for (const next of [{ previous: { hash } }, { build }]) {
		expect(() => store.publish(id, { ...next, enabled: false }, event)).toThrow("Missing installed");
	}
	expect(() => store.publish(id, { enabled: false, hash: "invalid" }, event)).toThrow("Invalid module");
	expect(store.read(id)).toMatchObject({ enabled: true, hash });
	const path = join(root, "modules", `${id}.json`);
	for (const invalid of [{ previous: { hash } }, { build }, { hash: 0 }]) {
		writeFileSync(path, JSON.stringify({ enabled: false, ...invalid }));
		expect(() => store.read(id)).toThrow(/Missing installed|Invalid saved/);
	}
});

it("leaves the selected module usable when cleanup hits an unexpected directory", () => {
	const { id, store } = revisions();
	const warning = watchWarnings();
	const hash = store.stage(id, "selected");
	const blocked = store.file(id, "b".repeat(64));
	mkdirSync(blocked);
	store.clean(id, { hash, enabled: true });
	expect(warning).toHaveBeenCalledWith(expect.stringContaining("Cleaning unused extension files"));
	expect(existsSync(blocked)).toBe(true);
	expect(store.isStaged(store.file(id, hash))).toBe(true);
});

it.skipIf(process.platform === "win32")("keeps a published revision visible when directory sync fails", () => {
	const { root, id, store } = revisions();
	const warning = watchWarnings();
	const hash = store.stage(id, "selected");
	vi.mocked(fsyncSync).mockImplementationOnce(() => {
		throw new Error("Directory sync failed");
	});
	store.publish(id, { enabled: true, hash }, { action: "install", outcome: "applied", revision: hash });
	expect(warning).toHaveBeenCalledWith(expect.stringContaining("Directory sync failed"));
	expect(new RevisionStore(root).read(id)).toMatchObject({ enabled: true, hash, history: [{ number: 1 }] });
});

it("reopens a bounded history, keeps the rollback file and rejects a replaced revision", () => {
	const { root, id, store } = revisions();
	expect(store.read(id)).toBeUndefined();
	expect(() => store.clean("../other")).toThrow(/Invalid module/);
	store.clean(id);
	const old = store.stage(id, "old");
	const hash = store.stage(id, "selected");
	const unused = store.stage(id, "unused");
	const selection: ModuleSelection = { enabled: true, hash, previous: { hash: old } };
	for (let i = 0; i < 52; i++) store.publish(id, selection, { action: "install", outcome: "applied", revision: hash });
	const latest = new RevisionStore(root).read(id);
	expect(latest?.history).toHaveLength(50);
	expect(latest?.history?.[0]?.number).toBe(3);
	expect(latest?.history?.at(-1)?.number).toBe(52);
	store.clean(id, latest);
	expect(existsSync(store.file(id, unused))).toBe(false);
	expect(store.isStaged(store.file(id, old))).toBe(true);
	expect(store.stagedRevision(store.file(id, old))).toEqual({ id, revision: old });
	expect(store.stagedRevision(join(root, "separate.mjs"))).toBeUndefined();
	expect(store.isStaged(join(root, "separate.mjs"))).toBe(false);
	expect(store.isStaged(join(root, "modules", "unmanaged.mjs"))).toBe(false);
	expect(store.stage(id, "selected")).toBe(hash);
	writeFileSync(store.file(id, hash), "replaced");
	expect(() => store.isStaged(store.file(id, hash))).toThrow(/changed/);
	expect(() => store.stage(id, "selected")).toThrow(/changed/);
	expect(() => store.publish(id, { enabled: true }, { action: "install", outcome: "failed" })).toThrow(/Missing/);
	expect(store.read(id)).toEqual(latest);
});

it("keeps the saved selection and the caller's history unchanged when publication fails", () => {
	const { root, id, store } = revisions();
	const hash = store.stage(id, "original");
	const original: ModuleSelection = { enabled: true, hash };
	store.publish(id, original, { action: "install", outcome: "applied", revision: hash });
	const revision = store.stage(id, "replacement");
	const publish = (selection: ModuleSelection) =>
		store.publish(id, selection, { action: "update", outcome: "applied", revision });
	const next = { ...original, hash: revision };
	expect(() => publish(Object.freeze({ ...next }))).toThrow();
	expect(store.read(id)).toEqual(original);
	writeFileSync(join(root, "modules", `${id}.json.tmp`), "pending");
	expect(() => publish(next)).toThrow();
	expect(next.history).toBe(original.history);
	const fresh: ModuleSelection = { enabled: true, hash: revision };
	expect(() => publish(fresh)).toThrow();
	expect(fresh).not.toHaveProperty("history");
	expect(store.read(id)).toEqual(original);
});

it("publishes the revision without a directory fsync on Windows", () => {
	const { id, store } = revisions();
	const hash = store.stage(id, "chosen");
	vi.mocked(fsyncSync).mockClear();
	vi.stubGlobal("process", Object.create(process, { platform: { value: "win32" } }));
	try {
		store.publish(id, { enabled: true, hash }, { action: "install", outcome: "applied", revision: hash });
	} finally {
		vi.unstubAllGlobals();
	}
	expect(fsyncSync).not.toHaveBeenCalled();
	expect(store.read(id)).toMatchObject({ enabled: true, hash });
});
