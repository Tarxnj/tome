import { isPluginName } from "@tome/kit/plugins";
import type { Provider } from "@tome/ai";
import type { Extension, ToolRegistration } from "@tome/agent";
import {
	readToolViews,
	readUiExtensions,
	readWorkspaceViews,
	type ToolView,
	type UiExtension,
	type WorkspaceView,
} from "@tome/shared";
import type { ApprovalPolicy } from "../../plugins/approvals/server/approval-extension.js";
import type { AppContext, AppHandlers } from "./app-registry.js";
import { sha256Hex } from "../security.js";

/** Host callbacks distributed with an agent module under one plugin version. */
export type ExtensionBundle = {
	readonly apiVersion: 1;
	readonly version: string;
	start?(context: AppContext): AppHandlers | Promise<AppHandlers>;
};

/** An extension receives the host-selected conversation identity, never the draft or search query. */
export interface ContextScope {
	readonly channelId: string;
	readonly profileId: string;
	readonly agentId: string;
	readonly signal: AbortSignal;
}

/** The source owns the stable id and changes revision when the selected subject changes. */
export interface ContextResource {
	readonly id: string;
	readonly name: string;
	readonly revision: string;
	readonly includesImage: boolean;
}

/** Return the current resource and its excerpt. An advertised image must accompany the text. */
export type ContextContent = ContextResource & { readonly text: string } & (
		| { readonly includesImage: false; readonly image?: never }
		| { readonly includesImage: true; readonly image: { readonly mimeType: string; readonly data: Uint8Array } }
	);

/** Read-only context for private chats, guarded by the extension's own enabled tool. */
export interface ContextSource {
	readonly tool: string;
	list(scope: ContextScope): readonly ContextResource[] | Promise<readonly ContextResource[]>;
	/** Check the current grant and return the resource's actual identity, or undefined if unavailable. */
	read(
		scope: ContextScope,
		resource: ContextResource,
	): ContextContent | undefined | Promise<ContextContent | undefined>;
}

/** Agent contributions the workspace can render, including optional panels, tool views and approval policy. */
export type AgentExtension = Extension & {
	readonly bundle?: ExtensionBundle;
	/** Model providers under plugin.<name> or plugin.<name>.<suffix>, loaded on the host and in chat workers. */
	readonly providers?: readonly Provider[];
	/** Public Markdown offered through lookup_docs while the extension is available. */
	readonly documentation?: string;
	readonly approvalPolicy?: ApprovalPolicy;
	readonly contextSource?: ContextSource;
	readonly ui?: UiExtension;
	/** Trusted browser module from this host plugin. HTML panels run separately in a sandbox. */
	readonly workspace?: Omit<WorkspaceView, "name">;
	readonly toolView?: ToolView;
};

// A spread drops prototype methods. Bind them before the host wraps a tool or compares it with a worker's copy.
export function toolRegistration(tool: ToolRegistration): ToolRegistration {
	if (Object.getPrototypeOf(tool) === Object.prototype) return tool;
	const {
		name,
		description,
		parameters,
		constrainedSampling,
		replay,
		namespace,
		executionMode,
		structuredOutputSchema,
		callers,
		deferred,
		outputLimits,
		execute,
		prepareArguments,
		subject,
		cancel,
	} = tool;
	return {
		name,
		description,
		parameters,
		...(constrainedSampling !== undefined && { constrainedSampling }),
		...(replay !== undefined && { replay }),
		...(namespace !== undefined && { namespace }),
		...(executionMode !== undefined && { executionMode }),
		...(structuredOutputSchema !== undefined && { structuredOutputSchema }),
		...(callers !== undefined && { callers }),
		...(deferred !== undefined && { deferred }),
		...(outputLimits !== undefined && { outputLimits }),
		execute: execute.bind(tool),
		...(prepareArguments && { prepareArguments: prepareArguments.bind(tool) }),
		...(subject && { subject: subject.bind(tool) }),
		...(cancel && { cancel: cancel.bind(tool) }),
	};
}

export function extensionContextSource({ name, tools, contextSource: source }: AgentExtension) {
	if (source === undefined) return;
	if (
		!isPluginName(name) ||
		typeof source?.list !== "function" ||
		typeof source.read !== "function" ||
		!tools?.some((tool) => tool.name === source.tool)
	)
		throw new Error("A context source needs a plugin name, list and read callbacks and its own tool.");
	return source;
}

export function extensionViews(extensions: readonly AgentExtension[], standalone: readonly UiExtension[]) {
	const panels = [...standalone];
	const tools: ToolView[] = [];
	const workspaces: WorkspaceView[] = [];
	for (const extension of extensions) {
		const { name, ui, toolView, tools: owned, documentation } = extension;
		extensionContextSource(extension);
		if (
			documentation !== undefined &&
			(typeof documentation !== "string" ||
				!documentation.trim() ||
				documentation.length > 65536 ||
				!/^[\w.:-]{1,96}$/.test(name))
		)
			throw new Error("Plugin guides require a short identifier and up to 65,536 characters of Markdown.");
		if (ui !== undefined) panels.push(ui);
		if (extension.workspace !== undefined) workspaces.push({ ...extension.workspace, name });
		if (toolView === undefined) continue;
		if (!owned?.some((tool) => tool.name === toolView?.tool)) {
			throw new Error("An extension can only display its own tool.");
		}
		tools.push(toolView);
	}
	const bundles = extensions.flatMap(({ name, bundle }) => (bundle ? [{ name, version: bundle.version }] : []));
	const snapshot = {
		ui: readUiExtensions(panels),
		tools: readToolViews(tools),
		bundles,
		...(workspaces.length > 0 && { workspaces: readWorkspaceViews(workspaces) }),
	};
	return { ...snapshot, revision: sha256Hex(JSON.stringify(snapshot)) };
}
