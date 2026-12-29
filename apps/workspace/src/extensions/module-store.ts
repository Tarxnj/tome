import { loadExtensionModule } from "@tome/agent/hot-reload/node";
import { ModulePackages, RevisionStore } from "@tome/kit/plugins/node";
import { fileURLToPath } from "node:url";
import { fileExtension } from "./extension-bundle.js";

export const pluginImports = Object.freeze({
	"@tome/server/v1": fileURLToPath(import.meta.resolve("@tome/server/v1")),
	"@tome/ai": fileURLToPath(import.meta.resolve("@tome/ai")),
});

export class ModuleStore extends RevisionStore {
	readonly packages: ModulePackages;
	constructor(dataDir: string) {
		super(dataDir);
		this.packages = new ModulePackages(dataDir, { imports: pluginImports });
	}

	load(path: string) {
		if (!this.isStaged(path)) return loadExtensionModule(path);
		return this.packages
			.load(path, (file) => loadExtensionModule(file, { cacheBust: false }))
			.then((extensions) => extensions.map(fileExtension));
	}
}
