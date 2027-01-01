import { isAbsolute } from "node:path";
import type { PluginRequest } from "@tome/shared";
import type { TomeDb } from "../../../src/storage/database.js";
import { assertWithinWorkspace } from "../../../src/security.js";

// Bind the decision to the same location the host will actually stage.
export function chatPackage({ plugin, action, source }: PluginRequest, workspace: string, db: TomeDb) {
	if (typeof plugin === "string" || action !== "install" || source !== undefined)
		throw new Error("Use install with a pinned package.");
	if (plugin.kind === "npm") {
		if (plugin.registry !== undefined) throw new Error("Use Settings to choose a custom registry.");
		return plugin;
	}
	if (isAbsolute(plugin.repository))
		return {
			...plugin,
			repository: assertWithinWorkspace(workspace, plugin.repository, db.sensitiveInternalPaths(), db),
		};
	if (!/^https:\/\/github\.com\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(plugin.repository))
		throw new Error("Choose a project repository or a GitHub HTTPS URL.");
	return plugin;
}
