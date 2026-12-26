import type { ModelThinkingLevel } from "@tome/ai";
import type { ActivityMap, WorkflowDefinition } from "@tome/core/engine";
import type { AgentState } from "../agents/agent-options.ts";
import type { ToolRegistration, ToolNamespace } from "../tools/tool-execution.ts";
import type { PromptSection, Wrap, AgentHooks } from "./hooks.ts";

/** A named set of contributions installed or replaced as one registry entry. */
export type Extension<T extends ToolRegistration = ToolRegistration> = {
	readonly name: string;
	readonly namespace?: ToolNamespace;
	readonly namespaces?: readonly ToolNamespace[];
	readonly tools?: readonly T[];
	readonly sections?: readonly PromptSection<T>[];
	readonly hooks?: AgentHooks;
	readonly wraps?: readonly Wrap<T>[];
	readonly workflows?: readonly WorkflowDefinition[];
	readonly activities?: ActivityMap;
};

/** A point-in-time view of installed extensions and their tool and prompt contributions. */
export interface RegistrySnapshot<T extends ToolRegistration = ToolRegistration> {
	installed(): readonly Extension<T>[];
	extension(name: string): Extension<T> | undefined;
	tools(): readonly { readonly extension: Extension<T>; readonly tool: T }[];
	sections(): readonly { readonly extension: Extension<T>; readonly section: PromptSection<T> }[];
}

/** Read the current extension set and subscribe to changes without receiving mutation methods. */
export interface RegistryReader<T extends ToolRegistration = ToolRegistration> {
	snapshot(): RegistrySnapshot<T>;
	/** Validate synchronously before publication. Throw to reject the batch. Nested changes are refused. */
	beforeChange?(validate: (next: RegistrySnapshot<T>) => void): () => void;
	subscribe(listener: () => void): () => void;
	version?(): number;
}

/** Keep unrelated extensions installed unless the incoming list is a full replacement. */
export type RegistryReloadOptions = {
	/** Remove installed extensions not present in the reloaded list (default false). */
	readonly replaceAll?: boolean;
};

/** Manage extension registration and capture consistent snapshots for running agents. */
export interface Registry<T extends ToolRegistration = ToolRegistration> extends RegistryReader<T> {
	install(extension: Extension<T>): Extension<T>;
	/** Remove the current registration by name, or only that specific instance when given a definition. */
	uninstall(extension: Extension<T> | string): boolean;
	reload(extensions: readonly Extension<T>[], options?: RegistryReloadOptions): readonly Extension<T>[];
	version(): number;
}

/** The effective configuration and contributions available for a turn. */
export type ResolvedAgent<T extends ToolRegistration = ToolRegistration> = AgentState & {
	readonly thinkingLevel: ModelThinkingLevel;
	readonly extensions: readonly Extension<T>[];
	readonly tools: readonly T[];
	readonly callable: readonly T[];
	readonly deferred: readonly T[];
	readonly sections: readonly PromptSection<T>[];
};
