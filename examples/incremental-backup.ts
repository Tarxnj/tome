import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pruneReplicas, readReplica, restoreReplica, verifyReplica, writeReplica } from "@tome/spine/backup/node";

const scratch = await mkdtemp(join(tmpdir(), "tome-revisions-"));
try {
	const directory = join(scratch, "drive");
	const origin = join(scratch, "original");
	const target = join(scratch, "recovered");
	await mkdir(directory, { mode: 0o700 });
	await mkdir(origin);
	// An application keeps its writer ID across restarts and stores the key separately.
	const storage = { directory, key: randomBytes(32), writer: randomUUID() };
	const notes = join(origin, "notes.md");
	const preferences = join(origin, "settings.json");
	const files = [
		{ source: notes, path: "notes.md" },
		{ source: preferences, path: "settings.json" },
	];
	const save = async () => {
		const latest = await readReplica(storage);
		return writeReplica({ ...storage, origin, after: latest?.revision ?? 0, files });
	};
	await writeFile(preferences, '{"language":"fr"}');
	await writeFile(notes, "First draft.");
	const first = await save();
	assert.equal((await save()).revision, first.revision);

	const revision = "Ready for review.";
	await writeFile(notes, revision);
	const next = await save();
	assert.equal(next.revision, first.revision + 1);
	// On filesystems without hard links, an unchanged block also needs a copy.
	const checked = await verifyReplica({ ...storage, revision: next.revision });
	assert.equal(checked.revision, next.revision);
	await pruneReplicas({ ...storage, keep: 1 });
	await restoreReplica({ ...storage, target });
	assert.equal(await readFile(join(target, "notes.md"), "utf8"), revision);
	assert.equal(await readFile(join(target, "settings.json"), "utf8"), '{"language":"fr"}');
	console.log(`Restored revision ${next.revision} after writing ${next.bytesSent} bytes.`);
} finally {
	await rm(scratch, { recursive: true, force: true });
}
