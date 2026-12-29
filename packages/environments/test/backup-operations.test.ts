import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { backupOperation, sshReplicaStore } from "../src/node/ssh-backup.ts";

async function vault() {
	const root = await realpath(await mkdtemp(join(tmpdir(), "tome-backup-")));
	onTestFinished(() => rm(root, { force: true, recursive: true }));
	const exchange = (args: unknown[], signal: AbortSignal) => backupOperation(root, args, signal);
	const store = sshReplicaStore(async (args, signal) => ({ ok: true, value: await exchange(args, signal) }));
	return { root, store, exchange };
}

it("publishes only the supplied bytes and preserves a copied object after removing the original", async () => {
	const { root, store } = await vault();
	await writeFile(join(root, ".upload-part"), "pending");
	const data = Uint8Array.of(1, 255, 0, 2).subarray(1, 3);
	expect(await store.create("part", data)).toBe(true);
	expect(await store.create("part", new Uint8Array())).toBe(false);
	expect(await store.copy?.("part", "copy")).toBe(true);
	expect(await store.copy?.("part", "copy")).toBe(false);
	await store.remove("part");
	await store.remove("part");
	await expect(store.copy?.("part", "lost")).rejects.toMatchObject({ code: "ENOENT" });
	expect(await store.list()).toEqual(["copy"]);
	expect(await store.read("part", 2)).toBeUndefined();
	await expect(store.read("copy", 1)).rejects.toThrow(/exceeds/);
	expect(await store.read("copy", 2)).toEqual(data);
	expect(await store.create("empty", new Uint8Array())).toBe(true);
	expect(await store.read("empty", 0)).toEqual(new Uint8Array());
});

it("refuses invalid worker requests and respects cancellation before writing", async () => {
	const { root, exchange } = await vault();
	const signal = new AbortController().signal;
	await mkdir(join(root, "directory"));
	await expect(exchange(["read", "directory", 1], signal)).rejects.toThrow(/regular/);
	await expect(exchange(["create", "../bad", new Uint8Array()], signal)).rejects.toThrow(/Invalid/);
	await expect(exchange(["create", "bad", "text"], signal)).rejects.toThrow(/contents/);
	await expect(exchange(["read", "missing", 1.5], signal)).rejects.toThrow(/limit/);
	await expect(exchange(["replace", "directory"], signal)).rejects.toThrow(/Unknown/);
	await expect(exchange(["create", "cancelled", new Uint8Array()], AbortSignal.abort())).rejects.toThrow();
	await expect(readFile(join(root, "cancelled"))).rejects.toMatchObject({ code: "ENOENT" });
	await expect(backupOperation(".", ["list"], signal)).rejects.toThrow(/canonical/);
});

it.skipIf(process.platform === "win32")("refuses linked roots and linked backup objects", async () => {
	const { root, store } = await vault();
	const alias = join(root, ".alias");
	await symlink(root, alias);
	await expect(backupOperation(alias, ["list"], new AbortController().signal)).rejects.toThrow(/canonical/);
	await writeFile(join(root, "source"), "source");
	await symlink("source", join(root, "linked"));
	await expect(store.read("linked", 6)).rejects.toThrow(/regular/);
	await expect(store.copy?.("linked", "other")).rejects.toThrow(/regular/);
	await expect(store.remove("linked")).rejects.toThrow(/regular/);
	expect(await readFile(join(root, "source"), "utf8")).toBe("source");
});

it("rejects invalid transfer limits locally before dispatching the backup operation", async () => {
	const exchange = vi.fn(async () => ({ ok: true, value: new Uint8Array() }));
	const store = sshReplicaStore(exchange);
	for (const limit of [NaN, -1, 1.5, 32 * 1024 * 1024 + 1]) {
		await expect.soft(store.read("valid", limit)).rejects.toThrow(/limit/);
	}
	await expect.soft(store.read("../missing", 0)).rejects.toThrow(/Invalid/);
	expect(exchange).not.toHaveBeenCalled();
});

it("accepts only the expected reply for each backup operation and reports remote failures", async () => {
	const reply = (value: unknown) => sshReplicaStore(async () => ({ ok: true, value }));
	await expect(sshReplicaStore(async () => null).list()).rejects.toThrow(/Unexpected/);
	await expect(sshReplicaStore(async () => ({ ok: false, error: { message: "Disk full" } })).list()).rejects.toThrow(
		"Disk full",
	);
	await expect(reply(["good", "../bad"]).list()).rejects.toThrow(/listing/);
	await expect(reply("not binary").read("item", 10)).rejects.toThrow(/object/);
	await expect(reply(undefined).read("item", 10)).rejects.toThrow(/object/);
	expect(await reply(null).read("item", 10)).toBeUndefined();
	await expect(reply(new Uint8Array(2)).read("item", 1)).rejects.toThrow(/object/);
	await expect(reply(1).create("item", new Uint8Array())).rejects.toThrow(/write/);
	await expect.soft(reply(false).remove("item")).rejects.toThrow(/remov/);
	await expect.soft(reply("OK").remove("item")).rejects.toThrow(/remov/);
	await expect.soft(reply(undefined).remove("item")).rejects.toThrow(/remov/);
});
