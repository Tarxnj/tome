import { loadExtensionModule } from "@tome/agent/hot-reload/node";
import { ModulePackages, RevisionStore } from "@tome/kit/plugins/node";
import { fileURLToPath } from "node:url";
import type { LoadedModule } from "@tome/kit/protocol";
import type { AgentExtension } from "./agent-extension.js";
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

	async load(path: string): Promise<{ extensions: readonly AgentExtension[]; loaded?: LoadedModule }> {
		const loaded = this.stagedRevision(path);
		if (!loaded) return { extensions: await loadExtensionModule(path) };
		const extensions = await this.packages.load(path, (file) => loadExtensionModule(file, { cacheBust: false }));
		return { extensions: extensions.map(fileExtension), loaded };
	}
}
