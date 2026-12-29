import type { PromptObservation } from "../agents/prompt-inspection.ts";
import type { ClientIdentity, Models } from "@tome/ai";
import type { Context } from "@tome/kit/context";
import type { ExecutionEnv } from "@tome/environments";
import type { TelemetryCarrier, TelemetryContext } from "@tome/telemetry";
import type { Extension, RegistryReader, ResolvedAgent } from "../extensions/agent-extension.ts";
import type { ToolRegistration } from "../tools/tool-execution.ts";
import type { RuntimeSettings } from "../agents/agent-options.ts";
import type { ConversationId } from "../conversations/record-ids.ts";

/** Identifies the callback, extension or run that reported a failure to the host. */
export type ReportInfo =
	| { readonly kind: "host_error"; readonly callback: string }
	| { readonly kind: "extension_error"; readonly extension?: string; readonly hook?: string }
	| { readonly kind: "listener_error" }
	| { readonly kind: "run_error"; readonly runId: string; readonly conversationId: ConversationId };

/** The conversation and resolved agent for which the host selects a filesystem and process environment. */
export type EnvTarget = {
	readonly conversationId: ConversationId;
	readonly agent: ResolvedAgent;
};

/** Model, environment and extension services used when running agents. CreateRuntimeOptions also accepts storage and execution. */
export type RuntimeOptions<T extends ToolRegistration = ToolRegistration> = {
	readonly models: Models | (() => Models);
	readonly registry?: RegistryReader<T>;
	/** Return a promise only while selected tools are restoring. After it settles the runtime reads fresh agent settings and registry entries. */
	readonly prepareTools?: (activeTools: readonly string[]) => Promise<void> | undefined;
	readonly extensions?: readonly Extension<T>[];
	readonly env?:
		| ExecutionEnv
		| ((target: EnvTarget, context: Context) => ExecutionEnv | undefined | Promise<ExecutionEnv | undefined>);
	readonly settings?: RuntimeSettings | (() => RuntimeSettings | undefined);
	readonly identity?: ClientIdentity;
	readonly telemetry?: TelemetryContext;
	/** Observe a prepared prompt. A failed observer is reported and never retries the model call. */
	readonly onPrompt?: (observation: PromptObservation) => void | Promise<void>;
	readonly onReport?: (error: unknown, info: ReportInfo, context?: Context) => void;
	readonly now?: () => number;
	readonly trace?: TelemetryCarrier;
};
