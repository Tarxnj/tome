import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readReplica, restoreReplica, writeReplica } from "@tome/spine/backup/node";

function location(root, key) {
	return {
		directory: join(root, "drive"),
		writer: "home",
		origin: "notes",
		key,
		files: [{ path: "draft", source: join(root, "draft") }],
	};
}

async function checkRecovery(root) {
	const key = randomBytes(32);
	const options = location(root, key);
	await mkdir(options.directory);
	const file = join(root, "draft");
	await writeFile(file, "saved");
	await writeReplica({ ...options, after: 0 });
	await writeFile(file, "revised");

	const child = fork(import.meta.filename, [root], { serialization: "advanced" });
	const closed = once(child, "exit");
	try {
		child.send(key);
		const [state] = await once(child, "message", { signal: AbortSignal.timeout(15000) });
		assert.equal(state, "written");
	} finally {
		child.kill("SIGKILL");
		await closed;
	}
	const staged = (await readdir(options.directory)).find((name) => name.startsWith(".writing-"));
	assert.ok(staged);
	assert.equal((await readdir(join(options.directory, staged))).length, 1);
	assert.equal((await readReplica(options))?.revision, 1);
	for (const [revision, content] of [
		[1, "saved"],
		[2, "revised"],
	]) {
		if (revision === 2) await writeReplica({ ...options, after: 1 });
		const target = join(root, `restore-${revision}`);
		assert.equal((await restoreReplica({ ...options, target })).revision, revision);
		assert.equal(await readFile(join(target, "draft"), "utf8"), content);
	}
	console.log("A killed writer left revision 1 readable. The retry restored revision 2.");
}

if (process.send) {
	const [key] = await once(process, "message");
	const options = location(process.argv[2], key);
	async function* interrupted() {
		yield* options.files;
		process.send("written");
		await once(process, "disconnect");
		throw new Error("Backup was not interrupted");
	}
	await writeReplica({ ...options, after: 1, files: interrupted() });
} else {
	const root = await mkdtemp(join(tmpdir(), "tome-interruption-"));
	try {
		await checkRecovery(root);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
}
