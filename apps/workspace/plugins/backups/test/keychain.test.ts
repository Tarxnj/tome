import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { startServer } from "../../../test/host/fixtures/test-server.js";
import { SecretBox } from "../../../src/security.js";
import { runCli } from "../../../cli.js";
import { createTomeServer } from "../../../src/http/http-server.js";
import { copyWorkspace } from "../server/workspace-copy.js";

const store = vi.hoisted(() => ({
	keys: new Map<string, string>(),
	locked: false,
	lostReply: false,
	refuseRemoval: false,
	duringPut: async () => {},
	damaged: false,
}));
vi.mock("../../../src/storage/system-keychain.js", () => ({
	systemKeychain(account: string) {
		const check = () => {
			if (store.locked) throw new Error("private OS error");
		};
		const get = () => {
			check();
			return store.keys.get(account) ?? null;
		};
		return {
			read: get,
			async get() {
				return get();
			},
			async put(value: string) {
				check();
				store.keys.set(account, store.damaged ? "corrupt" : value);
				await store.duringPut();
			},
			async remove() {
				check();
				if (store.refuseRemoval) throw new Error("delete refused");
				const deleted = store.keys.delete(account);
				if (store.lostReply) throw new Error("store disconnected");
				return deleted;
			},
		};
	},
}));
afterEach(() => {
	store.keys.clear();
	store.damaged = false;
	store.locked = false;
	store.duringPut = async () => {};
	store.lostReply = false;
	store.refuseRemoval = false;
});

const path = "/api/backups/key-storage";
const set = (storage: string) => ({ method: "POST", body: JSON.stringify({ storage }) });

it("protects existing credentials across restarts and changes back with no extra copy", async () => {
	const { api, dataDir } = await startServer();
	const cipher = new SecretBox(dataDir).encrypt("stored credential");
	const file = join(dataDir, "master.key");
	const initial = readFileSync(file, "utf8");
	expect(await api(path)).toEqual({ status: 200, data: { storage: "file" } });
	for (let attempt = 0; attempt < 2; attempt++)
		expect(await api(path, set("keychain"))).toEqual({ status: 200, data: { storage: "keychain" } });
	expect(readFileSync(file, "utf8")).not.toContain(initial.trim());
	expect([...store.keys.values()]).toEqual([initial.trim()]);
	expect(new SecretBox(dataDir).decrypt(cipher)).toBe("stored credential");
	expect((await api(path, set("file"))).status).toBe(200);
	expect(new SecretBox(dataDir).decrypt(cipher)).toBe("stored credential");
	expect(readFileSync(file, "utf8")).toBe(initial);
	expect(store.keys.size).toBe(0);
	expect((await api(path, set("cloud"))).status).toBe(400);
	expect((await api(path, { method: "PUT" })).status).toBe(405);
});

it("refuses a locked or corrupt keychain without replacing good credentials", async () => {
	const { api, dataDir } = await startServer();
	const file = join(dataDir, "master.key");
	const initial = readFileSync(file, "utf8");
	store.locked = true;
	const failed = await api(path, set("keychain"));
	expect(failed.status).toBe(409);
	expect(JSON.stringify(failed)).not.toContain("private OS error");
	store.locked = false;
	store.damaged = true;
	expect((await api(path, set("keychain"))).status).toBe(409);
	expect(readFileSync(file, "utf8")).toBe(initial);
	expect(store.keys.size).toBe(0);
	store.damaged = false;
	expect((await api(path, set("keychain"))).status).toBe(200);
	const marker = readFileSync(file, "utf8");
	store.locked = true;
	expect(() => new SecretBox(dataDir)).toThrow(/keychain/i);
	expect((await api(path, set("file"))).status).toBe(409);
	store.locked = false;
	store.keys.clear();
	expect(() => new SecretBox(dataDir)).toThrow(/keychain/i);
	expect(readFileSync(file, "utf8")).toBe(marker);
});

it("exports only on explicit local request and restores a missing keychain from a matching recovery key", async () => {
	const { api, dataDir, server } = await startServer();
	const cipher = new SecretBox(dataDir).encrypt("private");
	expect((await api(path, set("keychain"))).status).toBe(200);
	await server.close();
	const args = ["--data-dir", dataDir];
	const copy = `${dataDir}-clone`;
	const folder = `${dataDir}-keys`;
	mkdirSync(folder, { mode: 0o700 });
	try {
		const recovery = join(folder, "master.key");
		await expect(runCli(["keychain", "export", dataDir, ...args])).rejects.toThrow(/outside/);
		await runCli(["keychain", "export", folder, ...args]);
		expect(existsSync(recovery)).toBe(true);
		await expect(runCli(["keychain", "export", folder, ...args])).rejects.toThrow(/exist/i);
		copyWorkspace(dataDir, copy);
		expect(new SecretBox(copy).decrypt(cipher)).toBe("private");
		expect(readFileSync(join(copy, "master.key"))).toEqual(readFileSync(recovery));
		store.keys.clear();
		const wrong = join(folder, "other.key");
		writeFileSync(wrong, Buffer.alloc(32).toString("base64"));
		await expect(runCli(["keychain", "recover", wrong, ...args])).rejects.toThrow(/match/i);
		await runCli(["keychain", "recover", recovery, ...args]);
		expect(new SecretBox(dataDir).decrypt(cipher)).toBe("private");
		expect(readFileSync(join(dataDir, "master.key"))).toEqual(readFileSync(recovery));
	} finally {
		for (const dir of [folder, copy]) rmSync(dir, { recursive: true, force: true });
	}
});

it("keeps the verified local file if the keychain drops its reply after deletion", async () => {
	const { api, dataDir } = await startServer();
	const cipher = new SecretBox(dataDir).encrypt("preserved");
	expect((await api(path, set("keychain"))).status).toBe(200);
	store.lostReply = true;
	const reply = await api(path, set("file"));
	expect(new SecretBox(dataDir).decrypt(cipher)).toBe("preserved");
	expect(reply.status).toBe(200);
});

it("excludes concurrent changes and preserves an externally changed record", async () => {
	const { api, dataDir } = await startServer();
	const record = join(dataDir, "master.key");
	const updated = Buffer.alloc(32, 151).toString("base64");
	let concurrent: number | undefined;
	store.duringPut = async () => {
		concurrent = (await api(path, set("file"))).status;
		writeFileSync(record, updated);
	};
	expect((await api(path, set("keychain"))).status).toBe(409);
	expect(concurrent).toBe(409);
	expect(readFileSync(record, "utf8")).toBe(updated);
	expect(store.keys.size).toBe(0);
});

it("refuses unrecognized commands, bad markers, and a second recovery in file mode", async () => {
	const { server, dataDir } = await startServer();
	await server.close();
	const command = (...args: string[]) => runCli(["keychain", ...args, "--data-dir", dataDir]);
	await expect(command("unknown")).rejects.toThrow(/keychain/);
	await expect(command("status", "--dev")).rejects.toThrow(/tome keychain/);
	await expect(command("status", "--data-dir", dataDir)).rejects.toThrow(/data-dir/);
	await expect(command("recover", "unused")).rejects.toThrow(/already/);
	await command("status");
	await command("enable");
	await command("disable");
	const record = join(dataDir, "master.key");
	writeFileSync(record, "tome-keychain-v1:invalid");
	expect(() => new SecretBox(dataDir)).toThrow(/keychain/);
	expect(store.keys.size).toBe(0);
});

it("restores the keychain marker when the OS refuses deletion and the original entry is intact", async () => {
	const { api, dataDir } = await startServer();
	const secret = new SecretBox(dataDir).encrypt("check");
	await api(path, set("keychain"));
	const file = join(dataDir, "master.key");
	const record = readFileSync(file, "utf8");
	store.refuseRemoval = true;
	expect((await api(path, set("file"))).status).toBe(409);
	expect(readFileSync(file, "utf8")).toBe(record);
	expect(new SecretBox(dataDir).decrypt(secret)).toBe("check");
	expect(store.keys.size).toBe(1);
});

it("blocks startup on a missing key reference or replacement key and reopens with the original", async () => {
	const { api, server, dataDir } = await startServer();
	const file = join(dataDir, "master.key");
	const original = readFileSync(file);
	await api(path, set("keychain"));
	await server.close();
	const open = () => createTomeServer({ dataDir, port: 0, webDistDir: null });
	const check = async () => {
		const unexpected = await open();
		await unexpected.close();
	};
	rmSync(file);
	await expect(check()).rejects.toThrow(/master.key/);
	expect(existsSync(file)).toBe(false);
	writeFileSync(file, Buffer.alloc(32, 55).toString("base64"), { mode: 0o600 });
	await expect(check()).rejects.toThrow(/match.+workspace/);
	writeFileSync(file, original);
	await check();
});

it("does not replace or pin the wrong key when upgrading a workspace with existing sign-ins", async () => {
	const { server, dataDir } = await startServer();
	const file = join(dataDir, "master.key");
	const original = readFileSync(file);
	const payload = new SecretBox(dataDir).encrypt(JSON.stringify({ type: "api_key", key: "only a fixture" }));
	await server.db.sqlite.run(
		"INSERT INTO tome_app_credentials(provider_id, credential_type, payload_enc, updated_at) VALUES('fixture','api_key',?,?)",
		payload,
		new Date().toISOString(),
	);
	await server.db.sqlite.exec("DROP TABLE tome_app_key_identity");
	await server.close();
	const open = async () => {
		const restarted = await createTomeServer({ dataDir, port: 0, webDistDir: null });
		await restarted.close();
	};
	rmSync(file);
	await expect(open()).rejects.toThrow(/master.key/);
	expect(existsSync(file)).toBe(false);
	writeFileSync(file, Buffer.alloc(32, 31).toString("base64"), { mode: 0o600 });
	await expect(open()).rejects.toThrow(/original|match/i);
	writeFileSync(file, original);
	await open();
});
