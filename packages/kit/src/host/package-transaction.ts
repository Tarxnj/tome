import {
	closeSync,
	existsSync,
	fsyncSync,
	mkdirSync,
	openSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { Type } from "typebox";
import { readSchema } from "../transport/schema.ts";
import { ModuleRevision } from "../transport/protocol.ts";
import type { PluginPackageReview } from "./package-types.ts";

const saved = Type.Union([Type.String(), Type.Null()]);
const Journal = Type.Array(
	Type.Object({ id: ModuleRevision, revision: ModuleRevision, offer: saved, selection: saved }),
	{ minItems: 1, maxItems: 33 },
);

function syncDirectory(dir: string) {
	if (process.platform === "win32") return;
	const fd = openSync(dir, "r");
	try {
		fsyncSync(fd);
	} finally {
		closeSync(fd);
	}
}

export function writePointer(path: string, contents: string) {
	const dir = dirname(path);
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	const temp = `${path}.${randomUUID()}.tmp`;
	try {
		writeFileSync(temp, contents, { mode: 0o600, flag: "wx", flush: true });
		renameSync(temp, path);
	} finally {
		rmSync(temp, { force: true });
	}
}

function readPointer(path: string) {
	return existsSync(path) ? readFileSync(path, "utf8") : null;
}

function restorePointer(path: string, contents: string | null) {
	if (contents === null) rmSync(path, { force: true });
	else writePointer(path, contents);
}

// A private host directory has one writer. Until the journal is removed, startup restores every previous pointer.
export class PackageTransaction {
	readonly #journal: string;
	readonly #dir: string;
	constructor(dir: string) {
		this.#dir = dir;
		this.#journal = join(dir, "pending-install.json");
	}
	#offer(id: string) {
		return join(this.#dir, "offers", `${id}.json`);
	}
	#selection(id: string) {
		return join(dirname(this.#dir), `${id}.json`);
	}
	#finish() {
		for (const dir of [join(this.#dir, "offers"), dirname(this.#dir)]) if (existsSync(dir)) syncDirectory(dir);
		rmSync(this.#journal);
		try {
			syncDirectory(this.#dir);
		} catch (error) {
			process.emitWarning(`Could not sync the saved package group: ${String(error)}`);
		}
	}
	recover() {
		if (!existsSync(this.#journal)) return;
		const data = readSchema(Journal, JSON.parse(readFileSync(this.#journal, "utf8")));
		for (const { id, revision, offer, selection } of data) {
			restorePointer(this.#offer(id), offer);
			restorePointer(this.#selection(id), selection);
			rmSync(join(this.#dir, "accepted", id, revision), { recursive: true, force: true });
		}
		this.#finish();
	}
	run(reviews: readonly PluginPackageReview[], apply: () => void) {
		if (existsSync(this.#journal)) throw new Error("Restart the host to finish recovering a package installation.");
		const before = reviews.map(({ id, revision }) => ({
			id,
			revision,
			offer: readPointer(this.#offer(id)),
			selection: readPointer(this.#selection(id)),
		}));
		writePointer(this.#journal, JSON.stringify(readSchema(Journal, before)));
		try {
			syncDirectory(this.#dir);
			apply();
			this.#finish();
		} catch (error) {
			this.recover();
			throw error;
		}
	}
}
