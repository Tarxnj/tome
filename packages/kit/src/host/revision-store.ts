import {
	closeSync,
	existsSync,
	fsyncSync,
	mkdirSync,
	openSync,
	readFileSync,
	readdirSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { createHash } from "node:crypto";
import { type Static, Type } from "typebox";
import { Check } from "typebox/value";
import {
	ModuleChange,
	ModuleRevision,
	type LoadedModule,
	type ModuleFailure,
	type ModuleAction,
} from "../transport/protocol.ts";

import { warn, errorMessage } from "../error-message.ts";
import { exactVersion, minimumVersion } from "./package-types.ts";

const failureReasons = {
	source: "Could not prepare the selected file.",
	stale: "Source changed after review.",
	validation: "Module validation failed.",
	activation: "The service or a worker rejected the change.",
	save: "Could not save the selection.",
} satisfies Record<ModuleFailure, string>;

export function sha256Hex(source: string) {
	return createHash("sha256").update(source).digest("hex");
}

function checkDigest(value: string) {
	if (!Check(ModuleRevision, value)) throw new Error("Invalid module ID or revision.");
}

const BuildInputs = Type.Object({
	hash: ModuleRevision,
	context: Type.Optional(ModuleRevision),
	directFiles: Type.Optional(Type.Boolean()),
	files: Type.Array(Type.Object({ path: Type.String(), hash: ModuleRevision }), { minItems: 1 }),
});
export type BuildInputs = Static<typeof BuildInputs>;

const Release = Type.Object({
	version: Type.String({ pattern: exactVersion.source }),
	requires: Type.Array(
		Type.Object({
			id: ModuleRevision,
			name: Type.String(),
			minimumVersion: Type.Optional(Type.String({ pattern: minimumVersion.source })),
		}),
	),
});
const Selection = Type.Object({
	release: Type.Optional(Release),
	build: Type.Optional(BuildInputs),
	hash: Type.Optional(ModuleRevision),
	version: Type.Optional(Type.String()),
	enabled: Type.Boolean(),
	previous: Type.Optional(
		Type.Object({ hash: ModuleRevision, version: Type.Optional(Type.String()), release: Type.Optional(Release) }),
	),
	history: Type.Optional(Type.Array(ModuleChange)),
});
export type ModuleSelection = Static<typeof Selection>;

/** Keep the selected plugin revision and its last 50 deployment decisions in a private directory. */
export class RevisionStore {
	readonly #dir: string;
	constructor(dataDir: string) {
		this.#dir = join(dataDir, "modules");
	}

	read(id: string) {
		checkDigest(id);
		const path = join(this.#dir, `${id}.json`);
		if (!existsSync(path)) return;
		const saved: unknown = JSON.parse(readFileSync(path, "utf8"));
		if (!Check(Selection, saved)) throw new Error("Invalid saved module selection.");
		if (!saved.hash && (saved.enabled || saved.previous || saved.build || saved.release))
			throw new Error("Missing installed extension revision.");
		return saved;
	}

	file(id: string, hash: string) {
		checkDigest(id);
		checkDigest(hash);
		return join(this.#dir, `${id}-${hash}.mjs`);
	}

	verify(path: string, hash: string) {
		if (sha256Hex(readFileSync(path, "utf8")) !== hash) throw new Error("Installed module content changed.");
	}

	/** Verify a staged file and identify the revision without exposing its path. */
	stagedRevision(path: string): LoadedModule | undefined {
		if (dirname(path) !== this.#dir) return;
		const match = /^([a-f0-9]{64})-([a-f0-9]{64})\.mjs$/.exec(basename(path));
		if (!match?.[1] || !match[2]) return;
		this.verify(path, match[2]);
		return { id: match[1], revision: match[2] };
	}

	isStaged(path: string) {
		return !!this.stagedRevision(path);
	}

	stage(id: string, source: string) {
		checkDigest(id);
		mkdirSync(this.#dir, { recursive: true, mode: 0o700 });
		const hash = sha256Hex(source);
		const path = this.file(id, hash);
		if (existsSync(path)) this.verify(path, hash);
		else this.#write(path, source);
		return hash;
	}

	/** Retain the active selection when recording a rejected change. A reporting failure never masks the original error. */
	recordFailure(
		id: string,
		selected: ModuleSelection,
		action: ModuleAction,
		failure: ModuleFailure,
		attempt?: Pick<ModuleSelection, "hash" | "version">,
	) {
		try {
			this.publish(id, selected, {
				action,
				outcome: "failed",
				failure,
				reason: failureReasons[failure],
				...(attempt?.hash !== undefined && { revision: attempt.hash }),
				...(attempt?.version !== undefined && { version: attempt.version }),
			});
		} catch (error) {
			warn(`Could not record extension failure: ${errorMessage(error)}`);
		}
	}

	// Only this pointer selects a revision at boot. Temporary and unreferenced files never run.
	publish(id: string, selected: ModuleSelection, event: Omit<ModuleChange, "number" | "at">) {
		checkDigest(id);
		const { hash, enabled, version, previous, build, release } = selected;
		if (!hash && (enabled || previous || build || release)) throw new Error("Missing installed extension revision.");
		const prior = selected.history;
		const number = (prior?.at(-1)?.number ?? 0) + 1;
		const history = [...(prior?.slice(-49) ?? []), { ...event, number, at: Date.now() }];
		mkdirSync(this.#dir, { recursive: true, mode: 0o700 });
		const next = { hash, enabled, version, previous, build, release, history };
		const serialized = JSON.stringify(next);
		if (!Check(Selection, JSON.parse(serialized))) throw new Error("Invalid module selection.");
		// A read-only caller object must fail before the selection becomes visible on disk.
		selected.history = history;
		try {
			this.#write(join(this.#dir, `${id}.json`), serialized);
		} catch (error) {
			if (prior) selected.history = prior;
			else delete selected.history;
			throw error;
		}
		if (process.platform === "win32") return;
		try {
			const dir = openSync(this.#dir, "r");
			try {
				fsyncSync(dir);
			} finally {
				closeSync(dir);
			}
		} catch (error) {
			// The rename is already visible. Rolling back here would split the running and saved versions.
			process.emitWarning(`Could not sync the extension directory: ${String(error)}`);
		}
	}

	#write(path: string, source: string) {
		const pending = `${path}.tmp`;
		writeFileSync(pending, source, { flag: "wx", mode: 0o600, flush: true });
		renameSync(pending, path);
	}

	clean(id: string, keep?: ModuleSelection) {
		checkDigest(id);
		if (!existsSync(this.#dir)) return;
		try {
			const owned = new RegExp(`^${id}-(?:[a-f0-9]{64})\\.mjs(?:\\.tmp)?$`);
			for (const file of readdirSync(this.#dir)) {
				if (
					file === `${id}.json.tmp` ||
					(owned.test(file) && file !== `${id}-${keep?.hash}.mjs` && file !== `${id}-${keep?.previous?.hash}.mjs`)
				)
					rmSync(join(this.#dir, file), { force: true });
			}
		} catch (error) {
			process.emitWarning(`Cleaning unused extension files: ${String(error)}`);
		}
	}
}
