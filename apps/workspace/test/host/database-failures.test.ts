import { chmodSync } from "node:fs";
import { stat, mkdtemp, realpath, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it, vi, onTestFinished } from "vitest";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { TomeDb } from "../../src/storage/database.js";
import { SecretBox } from "../../src/security.js";
import { SqliteCredentialStore } from "../../src/storage/credential-store.js";

vi.mock("node:fs", async (importOriginal) => {
	const fs = await importOriginal<typeof import("node:fs")>();
	return { ...fs, chmodSync: vi.fn(fs.chmodSync) };
});
vi.mock("@tome/spine/sqlite/node", async (importOriginal) => {
	const api = await importOriginal<typeof import("@tome/spine/sqlite/node")>();
	return { ...api, openNodeSqliteDatabase: vi.fn(api.openNodeSqliteDatabase) };
});

async function temporaryData() {
	const dir = await mkdtemp(join(tmpdir(), "tome-storage-failure-"));
	onTestFinished(async () => {
		vi.restoreAllMocks();
		vi.mocked(openNodeSqliteDatabase).mockReset();
		vi.mocked(chmodSync).mockReset();
		await rm(dir, { recursive: true, force: true });
	});
	return dir;
}

it("honors a failed database permission change even if the subsequent close also reports a failure", async () => {
	const dir = await temporaryData();
	const failure = Object.assign(new Error("Permission denied"), { code: "EPERM" });
	const { openNodeSqliteDatabase: open } =
		await vi.importActual<typeof import("@tome/spine/sqlite/node")>("@tome/spine/sqlite/node");
	vi.mocked(openNodeSqliteDatabase).mockImplementationOnce(async (...args) => {
		const db = await open(...args);
		const close = db.close.bind(db);
		vi.spyOn(db, "close").mockImplementationOnce(async () => {
			await close();
			throw new Error("Late error");
		});
		return db;
	});
	const canonicalDir = await realpath(dir);
	const { chmodSync: changeMode } = await vi.importActual<typeof import("node:fs")>("node:fs");
	vi.mocked(chmodSync).mockImplementation((file, mode) => {
		if (file === join(canonicalDir, "tome.sqlite")) throw failure;
		changeMode(file, mode);
	});
	const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	await expect(TomeDb.open(dir)).rejects.toBe(failure);
	expect(warn).toHaveBeenCalledWith(expect.stringContaining("Could not close the workspace"));
	vi.mocked(chmodSync).mockReset();
	const db = await TomeDb.open(dir);
	await db.close();
});

it("never acknowledges a settings change when the singleton row is missing, and repairs defaults on reopen", async () => {
	const dir = await temporaryData();
	const db = await TomeDb.open(dir);
	try {
		const folder = join(dir, "personal", "drafts");
		await db.updateSettings({ defaultWorkspaceDir: folder });
		expect((await stat(folder)).isDirectory()).toBe(true);
		await db.sqlite.run("DELETE FROM tome_app_settings");
		await expect(db.updateSettings({ askFirst: true })).rejects.toThrow(/settings/i);
		await expect(db.getSettings()).rejects.toThrow(/settings/i);
	} finally {
		await db.close();
	}
	const reopened = await TomeDb.open(dir);
	try {
		expect((await reopened.getSettings()).defaultWorkspaceDir).toBe(join(reopened.workspacesDir, "default"));
	} finally {
		await reopened.close();
	}
});

it("rejects a pre-cancelled credential change and admits the next change", async () => {
	const dir = await temporaryData();
	const db = await TomeDb.open(dir);
	try {
		const store = new SqliteCredentialStore(db.sqlite, new SecretBox(dir));
		const failure = new Error("Cancelled");
		const replace = vi.fn(async () => undefined);
		await expect(store.modify("private", replace, { signal: AbortSignal.abort(failure) })).rejects.toBe(failure);
		const value = { type: "api_key" as const, key: "local-test" };
		await store.modify("private", async () => value);
		expect(await store.read("private")).toEqual(value);
		expect(replace).not.toHaveBeenCalled();
	} finally {
		await db.close();
	}
});
