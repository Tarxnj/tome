import {
	copyFileSync,
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { assembleCatalog } from "./assemble.ts";
import { writeCatalogTypes } from "./write-catalog-modules.ts";
import {
	createModelDataManifest,
	groupProviderModelData,
	MODEL_DATA_MANIFEST_FILE,
	type ModelDataStructure,
	readModelDataProviderIds,
	validateGeneratedModelData,
	validateModelDataDirectory,
} from "./model-data.ts";
export interface CatalogOutputOptions {
	dataOnly: boolean;
	jsonOnly: boolean;
	jsonOutputDir?: string;
	pretty: boolean;
}
export function writeCatalog(
	root: string,
	catalog: ReturnType<typeof assembleCatalog>,
	options: CatalogOutputOptions,
): void {
	const encode = (value: unknown) => `${JSON.stringify(value, null, options.pretty ? 2 : undefined)}\n`;
	const ids = Object.keys(catalog).sort(),
		included = options.dataOnly ? readModelDataProviderIds(root) : ids;
	const missing = included.filter((id) => !Object.hasOwn(catalog, id));
	if (missing.length) throw new Error(`Cannot hydrate missing providers: ${missing.join(", ")}`);
	const structure: ModelDataStructure = {},
		files: Record<string, string> = {};
	for (const id of included) {
		const models = catalog[id];
		if (!models) throw new Error(`Missing model list for ${id}`);
		const grouped = groupProviderModelData(id, models);
		structure[id] = grouped.structure;
		files[`${id}.json`] = encode(grouped.groups);
	}
	if (!options.jsonOnly) {
		const providers = join(root, "src/providers");
		const current = join(providers, "data");
		const stage = mkdtempSync(join(providers, ".catalog-output-")),
			next = join(stage, "next"),
			previous = join(stage, "previous"),
			nextProviders = join(next, "src/providers"),
			nextData = join(nextProviders, "data"),
			previousData = join(previous, "src/providers/data"),
			displacedData = join(stage, "displaced-data");
		let preserveRecovery = false;
		try {
			mkdirSync(nextData, { recursive: true });
			for (const [name, content] of Object.entries(files)) writeFileSync(join(nextData, name), content);
			writeFileSync(
				join(nextData, MODEL_DATA_MANIFEST_FILE),
				encode(createModelDataManifest(structure, files, new Date().toISOString())),
			);
			validateModelDataDirectory(structure, nextData);
			const shards = readdirSync(providers).filter((name) => name.endsWith(".models.ts"));
			if (shards.length) {
				const missing = readModelDataProviderIds(root).filter((id) => !catalog[id]);
				if (missing.length) throw new Error(`Cannot replace missing providers: ${missing.join(", ")}`);
			}
			const generated = ["src/models.generated.ts", ...shards.map((name) => `src/providers/${name}`)];
			mkdirSync(join(previous, "src/providers"), { recursive: true });
			for (const file of generated) copyFileSync(join(root, file), join(previous, file));
			if (existsSync(current)) cpSync(current, previousData, { recursive: true });
			const replacements: string[] = [],
				removals: string[] = [];
			if (!options.dataOnly) {
				writeCatalogTypes(next, ids);
				validateGeneratedModelData(next);
				replacements.push(...ids.map((id) => `src/providers/${id}.models.ts`), "src/models.generated.ts");
				removals.push(...generated.filter((file) => !replacements.includes(file)));
			}
			const changed: string[] = [];
			let dataActivated = false;
			try {
				for (const file of replacements) {
					changed.push(file);
					renameSync(join(next, file), join(root, file));
				}
				for (const file of removals) {
					changed.push(file);
					rmSync(join(root, file));
				}
				if (existsSync(current)) renameSync(current, displacedData);
				renameSync(nextData, current);
				dataActivated = true;
				validateGeneratedModelData(root);
			} catch (error) {
				const failures: unknown[] = [];
				for (const file of changed.reverse())
					try {
						const backup = join(previous, file);
						if (existsSync(backup)) {
							const restore = join(stage, "restore");
							copyFileSync(backup, restore);
							renameSync(restore, join(root, file));
						} else rmSync(join(root, file), { force: true });
					} catch (cause) {
						failures.push(cause);
					}
				try {
					if (existsSync(displacedData)) {
						rmSync(current, { recursive: true, force: true });
						renameSync(displacedData, current);
					} else if (dataActivated) rmSync(current, { recursive: true, force: true });
				} catch (cause) {
					failures.push(cause);
				}
				if (failures.length) {
					preserveRecovery = true;
					throw new AggregateError(
						[error, ...failures],
						`Catalog activation failed. Recovery copy preserved at ${previous}`,
					);
				}
				throw error;
			}
		} finally {
			if (!preserveRecovery) rmSync(stage, { recursive: true, force: true });
		}
	}
	if (options.jsonOutputDir) {
		mkdirSync(dirname(options.jsonOutputDir), { recursive: true });
		const stage = mkdtempSync(join(dirname(options.jsonOutputDir), ".catalog-export-")),
			next = join(stage, "next"),
			previous = join(stage, "previous");
		let preserveRecovery = false;
		try {
			const directory = join(next, "providers");
			mkdirSync(directory, { recursive: true });
			const chats = Object.fromEntries(
				ids.map((id) => [
					id,
					Object.fromEntries(
						(catalog[id] ?? []).filter((model) => model.type === "chat").map((model) => [model.id, model]),
					),
				]),
			);
			writeFileSync(join(next, "models.json"), encode(chats));
			writeFileSync(join(next, "models.all.json"), encode(catalog));
			writeFileSync(join(next, "providers.json"), encode(ids));
			for (const id of ids) {
				writeFileSync(join(directory, `${id}.json`), encode(chats[id]));
				writeFileSync(join(directory, `${id}.all.json`), encode(catalog[id]));
			}
			if (existsSync(options.jsonOutputDir)) renameSync(options.jsonOutputDir, previous);
			try {
				renameSync(next, options.jsonOutputDir);
			} catch (error) {
				if (existsSync(previous))
					try {
						renameSync(previous, options.jsonOutputDir);
					} catch (cause) {
						preserveRecovery = true;
						throw new AggregateError(
							[error, cause],
							`Catalog export failed. Recovery copy preserved at ${previous}`,
						);
					}
				throw error;
			}
		} finally {
			if (!preserveRecovery) rmSync(stage, { recursive: true, force: true });
		}
	}
}
