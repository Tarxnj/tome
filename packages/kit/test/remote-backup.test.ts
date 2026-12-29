import crypto from "node:crypto";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it, onTestFinished, vi } from "vitest";
import {
	downloadRemoteReplica,
	listRemoteReplicaRevisions,
	listReplicaRevisions,
	pruneRemoteReplicas,
	remoteReplicaKey,
	restoreReplica,
	WebDavReplicaStore,
	writeRemoteReplica,
} from "../src/backup/node.ts";
import { webdavFixture } from "./fixtures/webdav.ts";

async function setup() {
	const root = await mkdtemp(join(tmpdir(), "tome-remote-backup-"));
	const dav = await webdavFixture();
	onTestFinished(async () => {
		await dav.close();
		await rm(root, { recursive: true, force: true });
	});
	const store = new WebDavReplicaStore({ url: dav.url, ca: dav.ca, username: "fixture", password: "local-password" });
	const source = join(root, "journal.txt");
	const media = join(root, "media.bin");
	await writeFile(source, "first revision");
	await writeFile(media, Buffer.alloc(400000, 53));
	const phrase = "keep this backup phrase offline";
	const key = await remoteReplicaKey(store, phrase, { create: true });
	const save = () =>
		writeRemoteReplica({
			store,
			key,
			stagingDirectory: root,
			writer: "fixture-writer",
			origin: "/offline-host",
			files: [
				{ path: "journal.txt", source },
				{ path: "media.bin", source: media },
			],
		});
	return { root, dav, store, source, media, phrase, key, save };
}

it("uploads encrypted HTTPS objects and restores on an independent host after the source is removed", async () => {
	const { root, dav, store, source, media, key, phrase, save } = await setup();
	await store.check();
	await expect(save()).resolves.toMatchObject({ revision: 1 });
	const writes = dav.events.filter((event) => event.method === "PUT");
	expect(writes.at(-1)?.name).toBe("rev-1-index");
	for (const body of dav.objects.values()) expect(body.includes(Buffer.from("first revision"))).toBe(false);
	await expect(save()).resolves.toMatchObject({ revision: 1, bytesSent: 0 });
	dav.events.length = 0;
	await writeFile(source, "second revision");
	await expect(save()).resolves.toMatchObject({ revision: 2, bytesSent: 15 });
	expect(dav.events.some((event) => event.method === "COPY")).toBe(true);
	expect(dav.events.filter((event) => event.method === "GET" && event.name.startsWith("block-"))).toHaveLength(0);
	await rm(source);
	await rm(media);
	const downloaded = join(root, "new-computer");
	await mkdir(downloaded);
	const recoveredKey = await remoteReplicaKey(store, phrase);
	expect(recoveredKey).toEqual(key);
	await downloadRemoteReplica({ store, key: recoveredKey, directory: downloaded });
	await restoreReplica({ directory: downloaded, key: recoveredKey, target: join(root, "restored") });
	expect(await readFile(join(root, "restored", "journal.txt"), "utf8")).toBe("second revision");
	expect(await readFile(join(root, "restored", "media.bin"))).toEqual(Buffer.alloc(400000, 53));
	await expect(
		pruneRemoteReplicas({ store, key, writer: "fixture-writer", keep: 1, stagingDirectory: root }),
	).resolves.toEqual([1]);
	expect(await listRemoteReplicaRevisions(store)).toEqual([2]);
	expect([...dav.objects.keys()].some((name) => name === "rev-1-index")).toBe(false);
});

it("keeps the last committed revision after an interrupted upload and authenticates before retention", async () => {
	const { root, dav, store, source, key, save } = await setup();
	await save();
	await writeFile(source, "changed after saved revision");
	const before = [...dav.objects.keys()];
	dav.failNext("PUT", "-index");
	await expect(save()).rejects.toThrow();
	expect([...dav.objects.keys()]).toEqual(before);
	expect(await listRemoteReplicaRevisions(store)).toEqual([1]);
	await expect(save()).resolves.toMatchObject({ revision: 2 });
	const corrupt = [...dav.objects.keys()].findLast((name) => name.startsWith("block-"));
	expect(corrupt).toBeDefined();
	if (!corrupt) throw new Error("Missing encrypted test block");
	dav.objects.set(corrupt, Buffer.from("damaged"));
	await expect(
		pruneRemoteReplicas({ store, key, writer: "fixture-writer", keep: 1, stagingDirectory: root }),
	).rejects.toThrow();
	expect(await listRemoteReplicaRevisions(store)).toEqual([2, 1]);
	const target = join(root, "download");
	await mkdir(target);
	await expect(downloadRemoteReplica({ store, key, directory: target })).rejects.toThrow();
	expect(await readdir(target)).toEqual([]);
});

it("rejects wrong sign-in, invalid TLS, wrong recovery phrases and overwriting WebDAV implementations", async () => {
	const { root, dav, store, phrase, save } = await setup();
	await save();
	const unauthenticated = new WebDavReplicaStore({ url: dav.url, ca: dav.ca, username: "fixture", password: "wrong" });
	await expect(unauthenticated.list()).rejects.toThrow(/sign-in/);
	await expect(
		new WebDavReplicaStore({ url: dav.url, username: "fixture", password: "local-password" }).list(),
	).rejects.toThrow();
	expect(
		() =>
			new WebDavReplicaStore({
				url: dav.url.replace("https:", "http:"),
				username: "fixture",
				password: "local-password",
			}),
	).toThrow(/HTTPS/);
	const wrong = await remoteReplicaKey(store, `${phrase} wrong`);
	const destination = join(root, "wrong-key");
	await mkdir(destination);
	await expect(downloadRemoteReplica({ store, key: wrong, directory: destination })).rejects.toThrow(/authenticate/);
	expect(await readdir(destination)).toEqual([]);
	dav.ignoreConditions();
	await expect(store.check()).rejects.toThrow(/conditional PUT/);
});

it("confirms a successful index write if the server loses the reply", async () => {
	const { dav, save, store, key, root } = await setup();
	dav.dropPublishReply();
	const { revision } = await save();
	expect(revision).toBe(1);
	expect(await listRemoteReplicaRevisions(store)).toEqual([1]);
	await expect(downloadRemoteReplica({ directory: root, key, store })).resolves.toMatchObject({ revision: 1 });
});

it("preserves recovery options if the remote key settings disappeared", async () => {
	const { store, phrase, save } = await setup();
	await save();
	await store.remove("recovery-key");
	await expect(remoteReplicaKey(store, phrase, { create: true })).rejects.toThrow(/missing/);
	expect(await store.read("recovery-key", 1024)).toBeUndefined();
});

it("keeps an interrupted download out of the local revision list until every block is saved", async () => {
	const { root, store, key, save } = await setup();
	await save();
	const directory = join(root, "destination");
	await mkdir(directory);
	const list = () => listReplicaRevisions(directory);
	const controller = new AbortController();
	const read = store.read.bind(store);
	const observed: number[][] = [];
	store.read = async (name, limit, signal) => {
		if (name.startsWith("block-")) {
			observed.push(await list());
			controller.abort();
		}
		return read(name, limit, signal);
	};
	await expect(downloadRemoteReplica({ directory, store, key, signal: controller.signal })).rejects.toThrow();
	expect(observed).toEqual([[]]);
	expect(await readdir(directory)).toEqual([]);
	store.read = read;
	await downloadRemoteReplica({ directory, store, key });
	expect(await list()).toEqual([1]);
	await expect(downloadRemoteReplica({ directory, store, key })).rejects.toThrow();
	expect(await list()).toEqual([1]);
});

it("reads the winning key settings after a simultaneous setup and rejects incomplete configuration", async () => {
	const { store, phrase, key, dav } = await setup();
	const name = "recovery-key";
	dav.replyOnce("GET", 404);
	expect(await remoteReplicaKey(store, phrase, { create: true })).toEqual(key);
	await expect(remoteReplicaKey(store, "too short")).rejects.toThrow(/passphrase/);
	dav.objects.delete(name);
	await expect(remoteReplicaKey(store, phrase)).rejects.toThrow(/No remote/);
	for (const value of [null, { version: 2 }, { version: 1, salt: null }, { version: 1, salt: "invalid" }]) {
		dav.objects.set(name, Buffer.from(JSON.stringify(value)));
		await expect(remoteReplicaKey(store, phrase)).rejects.toThrow(/Invalid remote/);
	}
});

it("rejects stale parents and collisions before publishing any replacement history", async () => {
	const { store, root, key, dav, media, source, save } = await setup();
	const write = (writer: string, after: number) =>
		writeRemoteReplica({
			store,
			stagingDirectory: root,
			key,
			writer,
			origin: "writer",
			after,
			files: [
				{ path: "new.txt", source },
				{ path: "media.bin", source: media },
			],
		});
	await expect(write("", 0)).rejects.toThrow(/writer/);
	await expect(write("fixture-writer", 1)).rejects.toThrow(/advanced/);
	await save();
	await expect(write("another-writer", 1)).rejects.toThrow(/different writer/);
	await writeFile(source, "another revision");
	const before = [...dav.objects.keys()];
	for (const operation of ["PUT", "COPY"]) {
		dav.replyOnce(operation, 412);
		await expect(save()).rejects.toThrow(/object changed/);
		expect([...dav.objects.keys()]).toEqual(before);
	}
	const list = store.list.bind(store);
	let calls = 0;
	store.list = async () => (++calls === 2 ? [...(await list()), "rev-2-index"] : list());
	await expect(save()).rejects.toThrow(/advanced/);
	expect([...dav.objects.keys()]).toEqual(before);
	store.list = list;
	const create = store.create.bind(store);
	store.create = async (name, body, signal) => (name.endsWith("-index") ? false : create(name, body, signal));
	await expect(save()).rejects.toThrow(/advanced/);
	expect([...dav.objects.keys()]).toEqual(before);
	store.create = create;
	await expect(write("fixture-writer", 1)).resolves.toMatchObject({ revision: 2 });
});

it("retires no indexes if the writer is different or the head changes during retention", async () => {
	const { store, root, key, dav, source, save } = await setup();
	const signal = new AbortController().signal;
	const prune = (keep: number, writer = "fixture-writer") =>
		pruneRemoteReplicas({ store, key, writer, keep, signal, stagingDirectory: root });
	await expect(prune(0)).rejects.toThrow(/Keep/);
	expect(await prune(1)).toEqual([]);
	await save();
	expect(await prune(1)).toEqual([]);
	await writeFile(source, "second");
	await save();
	await expect(prune(1, "different")).rejects.toThrow(/writer/);
	const list = store.list.bind(store);
	let calls = 0;
	store.list = async () => (++calls === 2 ? [...(await list()), "rev-3-index"] : list());
	await expect(prune(1)).rejects.toThrow(/advanced/);
	expect(await listRemoteReplicaRevisions(store)).toEqual([2, 1]);

	// An operator merged two remote folders containing histories from different writers.
	const revisions = new Map(dav.objects);
	dav.objects.clear();
	await writeRemoteReplica({
		store,
		key,
		writer: "second",
		origin: "other",
		files: [{ path: "note", source }],
		stagingDirectory: root,
	});
	const other = dav.objects.get("rev-1-index");
	if (!other) throw new Error("Missing second writer's index");
	for (const [name, bytes] of revisions) dav.objects.set(name, bytes);
	dav.objects.set("rev-1-index", other);
	await expect(prune(1)).rejects.toThrow(/writer/);
	expect(await listRemoteReplicaRevisions(store)).toEqual([2, 1]);
});

it("keeps incomplete remote copies out of local history and preserves data after ambiguous publication", async () => {
	const { store, root, key, save, dav } = await setup();
	const fetch = (revision?: number) =>
		downloadRemoteReplica({ store, key, directory: root, ...(revision !== undefined && { revision }) });
	await expect(fetch()).rejects.toThrow(/No published/);
	await expect(fetch(-1)).rejects.toThrow(/Invalid replica revision/);
	await expect(fetch(1)).rejects.toThrow(/revision is missing/);
	dav.failNext("PUT", "-index");
	dav.replyOnce("GET", 500);
	await expect(save()).rejects.toThrow(/Interrupted remote/);
	expect(await listRemoteReplicaRevisions(store)).toEqual([]);
	expect([...dav.objects.keys()].some((key) => key.startsWith("block-"))).toBe(true);
	await save();
	for (const name of dav.objects.keys()) if (name.startsWith("block-")) dav.objects.delete(name);
	await expect(fetch(1)).rejects.toThrow(/incomplete/);
	expect(await listReplicaRevisions(root)).toEqual([]);
});

it("reports a failed recovery key operation and retries with the same remote settings", async () => {
	const { store, phrase, key } = await setup();
	const failure = new Error("Worker unavailable");
	const operation = vi.spyOn(crypto, "scrypt").mockImplementationOnce((_input, _salt, _length, _options, finish) => {
		queueMicrotask(() => finish(failure, Buffer.alloc(0)));
	});
	try {
		syncBuiltinESMExports();
		await expect(remoteReplicaKey(store, phrase, { create: true })).rejects.toBe(failure);
	} finally {
		operation.mockRestore();
		syncBuiltinESMExports();
	}
	await expect(remoteReplicaKey(store, phrase)).resolves.toEqual(key);
});
