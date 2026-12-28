import { loadExtensionModule } from "@tome/agent/hot-reload/node";
import { RevisionStore } from "@tome/spine/plugins/node";
import { fileExtension } from "./extension-bundle.js";

export class ModuleStore extends RevisionStore {
	load(path: string) {
		if (!this.isStaged(path)) return loadExtensionModule(path);
		return loadExtensionModule(path, { cacheBust: false }).then((extensions) => extensions.map(fileExtension));
	}
}
