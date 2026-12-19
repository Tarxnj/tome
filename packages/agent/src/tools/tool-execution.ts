import type { Models, Tool, ToolCall, ToolResultMessage, Usage } from "@tome/ai";
import type { Context } from "@tome/core/context";
import type { ChildRunOptions, EngineJsonValue, RunOutcome, SignalSubscription } from "@tome/core/engine";
import type { JsonObject, JsonValue } from "@tome/core/json";
import type { ExecutionEnv, ShellOutputSkip, ShellOutputWindow } from "@tome/environments";
import type { Static, TSchema } from "typebox";
import type {
	EntryQuery,
	EntryRecord,
	StateDefinition,
	Cursor,
	ForkStatePolicy,
	Page,
} from "../conversations/conversation-records.ts";
import type { ConversationId, EntryId } from "../conversations/record-ids.ts";
import type { ToolExecutionMode } from "../agents/agent-options.ts";
import type { RegistrySnapshot, ResolvedAgent } from "../extensions/agent-extension.ts";

/** Structured information about one call retained with its tool result. */
export type ToolDiagnostic = {
	readonly severity: "info" | "warn" | "error";
	readonly message: string;
	readonly code?: string;
};

/** Instructions from a tool that affect how the agent loop continues. */
export type ToolControl = {
	readonly addTools?: readonly string[];
	readonly terminate?: boolean;
	readonly handoff?: string;
};

/** Model-visible output together with optional details, usage and execution controls. */
export type ToolExecutionResult<D = JsonValue, Output = JsonValue> = {
	readonly kind?: never;
	readonly output?: ToolResultMessage["content"];
	readonly structuredOutput?: Output & JsonValue;
	readonly isError?: boolean;
	readonly details?: D;
	readonly diagnostics?: readonly ToolDiagnostic[];
	readonly usage?: Usage;
	readonly control?: ToolControl;
};

/** Configure a call made by another tool, including how to identify it on replay. */
export type NestedCallOptions = {
	readonly key?: string;
	readonly progress?: boolean;
	/** Resolve the member inside this group of tools. */
	readonly namespace?: string;
};

/** The result of a delegated call, including its execution metadata. */
export type NestedToolExecutionResult = ToolExecutionResult & {
	/** Small display metadata from the tool's approved arguments, independent of output and details. */
	readonly subject?: JsonObject;
	readonly structured?: boolean;
	readonly callId: string;
	readonly isError: boolean;
	readonly diagnostics: readonly ToolDiagnostic[];
	readonly durationMs: number;
};

/** One tool invocation requested by another tool. */
export type NestedToolCall = {
	readonly callId: string;
	result(context?: Context): Promise<NestedToolExecutionResult>;
};

/** A named signal and key a suspended tool can wait for. */
export type ToolSignalSubscription = SignalSubscription;

/** Request a durable pause and preserve the state needed to resume the tool. */
export type ToolPark<C = JsonValue> =
	| {
			readonly kind: "sleep";
			readonly until?: number;
			readonly signals?: readonly ToolSignalSubscription[];
			readonly checkpoint?: C;
	  }
	| {
			readonly kind: "wait";
			/** Absolute deadline for an any-child wait. */
			readonly until?: number;
			readonly runIds: readonly string[];
			readonly policy?: "allSettled" | "any" | "failFast";
			/** Cancel and drain the other named runs after the first failure or winning result. Defaults to observing them. */
			readonly cancelRemaining?: boolean;
			readonly checkpoint?: C;
	  };

/** Reason a suspended tool resumed. */
export type ToolWake =
	| { readonly kind: "signal"; readonly signal: string; readonly key: string; readonly value: JsonValue }
	| { readonly kind: "timeout" }
	| {
			readonly kind: "children";
			readonly outcomes: readonly {
				readonly runId: string;
				readonly status: string;
				readonly value?: JsonValue;
				readonly error?: string;
			}[];
	  };

/** Timing information used by the tool gate while a call is suspended. */
export type GateSleep = {
	readonly until?: number;
	readonly signals?: readonly ToolSignalSubscription[];
};

/** Call information given to extension hooks around a tool invocation. */
export type ToolHookCall = ToolCall & {
	readonly parent?: { readonly runId: string; readonly callId: string };
};

type MemoValue<T> = T extends null | boolean | number | string
	? T
	: [T] extends [JsonValue]
		? T
		: T extends (...args: never[]) => unknown
			? never
			: T extends object
				? { [K in keyof T]: MemoValue<T[K]> }
				: never;

/** Services scoped to one call, including progress reporting, nested calls and suspension. */
export type ToolExecutionApi<D = unknown, C = unknown> = {
	readonly conversationId: ConversationId;
	readonly runId: string;
	readonly callId: string;
	readonly signal: AbortSignal;
	readonly models: Models;
	readonly registry: RegistrySnapshot;
	readonly env: ExecutionEnv | undefined;
	readonly outputWindow: ShellOutputWindow | undefined;
	readonly checkpoint?: C;
	readonly wake?: ToolWake;
	agent(context?: Context): Promise<ResolvedAgent>;
	now(): number;
	entry(id: EntryId, context?: Context): Promise<EntryRecord | undefined>;
	entries(
		query?: Omit<EntryQuery, "conversationId">,
		limit?: number,
		cursor?: Cursor,
		context?: Context,
	): Promise<Page<EntryRecord, Cursor>>;
	/** Available when the engine supports activity-owned children.
	 * Keys are scoped to this tool call. Replay reuses the first child's input and result.
	 */
	runWorkflow?<I extends EngineJsonValue, R extends EngineJsonValue = EngineJsonValue>(
		key: string,
		options: Pick<ChildRunOptions<I>, "workflow" | "version" | "input" | "concurrencyKey">,
	): Promise<RunOutcome<R>>;
	output(chunk: string | Uint8Array, skipped?: ShellOutputSkip): void;
	retainedOutput(): {
		readonly text: string;
		readonly truncated: boolean;
		readonly droppedBytes: number;
		readonly droppedLines: number;
	};
	diagnostic(diagnostic: ToolDiagnostic): void;
	details(value: D): void;
	getState<T = JsonValue>(namespace: string, context?: Context): Promise<T | undefined>;
	putState<T = JsonValue>(
		namespace: string,
		value: T,
		options?: { readonly forkPolicy?: ForkStatePolicy },
		context?: Context,
	): Promise<void>;
	readState<T>(state: StateDefinition<T>, context?: Context): Promise<T>;
	writeState<T>(state: StateDefinition<T>, value: T, context?: Context): Promise<void>;
	updateState<T>(state: StateDefinition<T>, updater: (current: T) => T, context?: Context): Promise<T>;
	getMemo<T = JsonValue>(key: string, context?: Context): Promise<T | undefined>;
	putMemo<T = JsonValue>(
		key: string,
		value: T & MemoValue<T>,
		options?: { readonly ifAbsent?: boolean },
		context?: Context,
	): Promise<T>;
	updateStateWithMemo?<T = JsonValue, M = JsonValue>(
		namespace: string,
		updater: (current: T | undefined) => (T & MemoValue<T>) | undefined,
		memo: { readonly key: string; readonly value: M & MemoValue<M> },
		options?: { readonly forkPolicy?: ForkStatePolicy },
		context?: Context,
	): Promise<{ readonly value: T | undefined; readonly memo: M; readonly created: boolean }>;
	/** Returns child run IDs only while all named calls are durably waiting. */
	suspendedNestedRunIds?(keys: readonly string[]): Promise<string[] | undefined>;
	executeTool(
		name: string,
		args: JsonObject,
		context: Context,
		options: NestedCallOptions & { readonly wait: false },
	): Promise<NestedToolCall>;
	executeTool(
		name: string,
		args: JsonObject,
		context: Context,
		options?: NestedCallOptions & { readonly wait?: true },
	): Promise<NestedToolExecutionResult>;
};

/** Infer the argument type from a schema or use an explicitly supplied argument shape. */
export type ToolArgs<P extends object> = P extends TSchema ? Static<P> : P;

/** A callable tool and its execution, visibility and retry policies. */
export type ToolRegistration<
	P extends object = object,
	D = unknown,
	C = unknown,
	Schema extends TSchema = TSchema,
> = Tool<P> & {
	/** A retry after interruption requires "safe" both at first execution and at recovery. Defaults to "unsafe". */
	readonly replay?: "safe" | "unsafe";
	readonly namespace?: ToolNamespace;
	readonly executionMode?: ToolExecutionMode;
	readonly prepareArguments?: (args: unknown) => unknown;
	/** Pure, synchronous projection for nested calls only. Return at most 1,024 compact JSON characters. */
	subject?(args: Readonly<ToolArgs<P>>): JsonObject;
	readonly structuredOutputSchema?: Schema;
	readonly callers?: readonly ("model" | "tools")[];
	readonly deferred?: true;
	readonly outputLimits?: {
		readonly maxBytes?: number;
		readonly maxLines?: number;
		readonly retain?: "head" | "tail";
	};
	execute(
		args: ToolArgs<P>,
		api: ToolExecutionApi<D, C>,
		context: Context,
	): Promise<ToolExecutionResult<D, NoInfer<Static<Schema>>> | ToolPark<C>>;
	cancel?(args: ToolArgs<P>, api: ToolExecutionApi<D, C>, context: Context): Promise<void>;
};

/** Groups related tool names under a shared namespace. */
export type ToolNamespace = {
	/** A connection is in progress. Wait for registry updates for up to one minute. */
	readonly pending?: boolean;
	readonly name: string;
	readonly description: string;
	readonly instructions?: string;
};
