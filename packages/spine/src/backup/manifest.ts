import { Type, type Static } from "typebox";
import { Check } from "typebox/value";
import { parseJson } from "../json.ts";

const part = Type.Object({
	path: Type.String(),
	mode: Type.Integer(),
	directory: Type.Boolean(),
	chunks: Type.Array(Type.String({ pattern: "^[a-f0-9]{64}$" })),
});
const indexSchema = Type.Object({
	version: Type.Literal(1),
	writer: Type.String(),
	origin: Type.String(),
	revision: Type.Integer(),
	createdAt: Type.Integer(),
	files: Type.Array(part),
});
export type ReplicaManifest = Static<typeof indexSchema>;

export function replicaPath(path: string) {
	if (
		path.length === 0 ||
		!path.isWellFormed() ||
		path.includes("\\") ||
		path.includes(":") ||
		path.includes("\0") ||
		path.split("/").some((s) => !s || s === "." || s === ".." || /[ .]$/.test(s))
	)
		throw new Error("Invalid replica path");
	return path;
}

export function assertReplicaLayout(paths: ReadonlyMap<string, boolean>) {
	for (const path of paths.keys()) {
		for (let i = path.indexOf("/"); i !== -1; i = path.indexOf("/", i + 1)) {
			if (paths.get(path.slice(0, i)) === false) throw new Error("Replica entry conflicts with a file");
		}
	}
}

/** Validate the whole index before a restore can select or write any of its entries. */
export function decodeManifest(body: string, revision: number): ReplicaManifest {
	const index = parseJson(body);
	if (!Check(indexSchema, index) || index.revision !== revision) throw new Error("Invalid replica manifest");
	const paths = new Map<string, boolean>();
	for (const file of index.files) {
		const name = replicaPath(file.path);
		if (paths.has(name) || (file.directory && file.chunks.length)) throw new Error("Invalid replica entry");
		paths.set(name, file.directory);
	}
	assertReplicaLayout(paths);
	return index;
}
