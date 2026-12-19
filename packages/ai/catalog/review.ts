import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { readModelDataProviderIds, validateGeneratedModelData, record } from "./model-data.ts";
import { writeCatalog } from "./output.ts";

function index(entries: unknown[]) {
	const models = new Map<string, Record<string, unknown>>();
	for (const entry of entries) {
		if (
			!record(entry) ||
			typeof entry.provider !== "string" ||
			typeof entry.id !== "string" ||
			typeof entry.type !== "string"
		)
			throw new Error("Invalid model identity");
		const key = JSON.stringify([entry.provider, entry.type, entry.id]);
		if (models.has(key)) throw new Error(`Duplicate catalog entry ${key}`);
		models.set(key, entry);
	}
	if (!models.size) throw new Error("Empty model catalog");
	return models;
}

export function compareModels(installed: unknown[], candidate: unknown[]) {
	const before = index(installed),
		after = index(candidate);
	const changes = [];
	for (const key of [...new Set([...before.keys(), ...after.keys()])].sort()) {
		const old = before.get(key),
			next = after.get(key);
		if (isDeepStrictEqual(old, next)) continue;
		const [provider, type, id] = JSON.parse(key) as [string, string, string];
		if (!old || !next) changes.push({ provider, type, id, change: old ? "removed" : "added" });
		else {
			const fields = Object.keys({ ...old, ...next })
				.filter((field) => !isDeepStrictEqual(old[field], next[field]))
				.sort();
			changes.push({ provider, type, id, change: "modified", fields });
		}
	}
	return changes;
}

function readModels(root: string) {
	validateGeneratedModelData(root);
	return readModelDataProviderIds(root).flatMap((provider) => {
		const file = join(root, "src/providers/data", `${provider}.json`);
		const groups = JSON.parse(readFileSync(file, "utf8")) as Record<string, Record<string, unknown>>;
		return Object.values(groups).flatMap((group) => Object.values(group));
	});
}

export function reviewCatalog(root: string, destination: string, catalog: Parameters<typeof writeCatalog>[1]) {
	const installed = readModels(root);
	mkdirSync(destination);
	mkdirSync(join(destination, "src/providers"), { recursive: true });
	for (const path of [
		"src/models.generated.ts",
		...readModelDataProviderIds(root).map((id) => `src/providers/${id}.models.ts`),
	]) {
		copyFileSync(join(root, path), join(destination, path));
	}
	writeCatalog(destination, catalog, { dataOnly: false, jsonOnly: false, pretty: false });
	const candidate = readModels(destination);
	const changes = compareModels(installed, candidate);
	const report = { installed: installed.length, candidate: candidate.length, changes };
	writeFileSync(join(destination, "review.json"), `${JSON.stringify(report, null, 2)}\n`);
	const count = (kind: string) => changes.filter((row) => row.change === kind).length;
	process.stdout.write(
		`${count("added")} additions, ${count("removed")} removals, ${count("modified")} modifications. Review ${join(destination, "review.json")}\n`,
	);
}
