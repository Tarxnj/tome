import { definePlugin as plugin } from "@tome/kit/plugins";
import type { SqliteExecutor } from "@tome/kit/sqlite";
import type { AppContext, HostRequest, HostSession } from "./app-registry.js";
import type { AgentExtension } from "./agent-extension.js";

/** Define a versioned workspace plugin. Its start callback receives the host services and its agent contribution inherits the plugin name. */
export const definePlugin: typeof plugin<
	AppContext,
	HostRequest,
	SqliteExecutor,
	Omit<AgentExtension, "bundle" | "name">,
	HostSession
> = plugin;

export type {
	AppExtension,
	AppContext,
	HostRequest,
	AppHandlers,
	HostSession,
	SharedItem,
	SharedResources,
} from "./app-registry.js";
export type {
	AgentExtension,
	ExtensionBundle,
	ContextScope,
	ContextResource,
	ContextContent,
	ContextSource,
} from "./agent-extension.js";
export type { SessionHost, SessionLauncher, SessionProcess } from "../workers/session-workers.js";
export type { ApiRequest } from "@tome/kit/http";
export { sendJson, readJsonBody } from "@tome/kit/http";
export { Type } from "typebox";
export { defineCatalog } from "@tome/kit/plugins";
export { defineObject, provideObject, sqliteObject } from "@tome/kit/objects";
export { defineRegistry, ContributionError } from "@tome/kit/registries";
export { defineHttpRoute } from "@tome/kit/http/plugins";
export { pluginScope, openPluginArchive } from "@tome/kit/sqlite";
