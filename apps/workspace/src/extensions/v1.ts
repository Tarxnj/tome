import { definePlugin as plugin } from "@tome/spine/plugins";
import type { SqliteExecutor } from "@tome/spine/sqlite";
import type { AppContext, HostRequest } from "./app-registry.js";
import type { AgentExtension } from "./agent-extension.js";

/** Define a versioned workspace plugin. Its start callback receives the host services and its agent contribution inherits the plugin name. */
export const definePlugin: typeof plugin<
	AppContext,
	HostRequest,
	SqliteExecutor,
	Omit<AgentExtension, "bundle" | "name">
> = plugin;

export type {
	AppExtension,
	AppContext,
	HostRequest,
	AppHandlers,
	SharedItem,
	SharedResources,
} from "./app-registry.js";
export type { AgentExtension, ExtensionBundle } from "./agent-extension.js";
export type { SessionHost, SessionLauncher, SessionProcess } from "../workers/session-workers.js";
export type { ApiRequest } from "@tome/spine/http";
export { sendJson, readJsonBody } from "@tome/spine/http";
