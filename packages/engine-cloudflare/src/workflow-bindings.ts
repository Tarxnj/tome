import type { CloudflareOwnership } from "./conversation-ownership.ts";
import type { ActivityMap, EngineJsonValue, WorkflowDefinition } from "@tome/core/engine";

export type CloudflareInstanceStatus = {
	readonly status:
		| "queued"
		| "running"
		| "paused"
		| "errored"
		| "terminated"
		| "complete"
		| "waiting"
		| "waitingForPause"
		| "rollingBack"
		| "unknown";
	readonly error?: { readonly name: string; readonly message: string } | string;
	readonly output?: unknown;
};

export type CloudflareWorkflowInstance = {
	readonly id: string;
	status(): Promise<CloudflareInstanceStatus>;
	sendEvent(options: { readonly type: string; readonly payload: unknown }): Promise<void>;
	terminate(): Promise<void>;
};

export type CloudflareWorkflowBinding<P = CloudflareWorkflowPayload> = {
	get(id: string): Promise<CloudflareWorkflowInstance>;
	create(options?: { readonly id?: string; readonly params?: P }): Promise<CloudflareWorkflowInstance>;
};

export type CloudflareWorkflowStepConfig = {
	readonly retries?: {
		readonly limit: number;
		readonly delay: number;
		readonly backoff?: "constant" | "linear" | "exponential";
	};
	readonly timeout?: number;
};

export type CloudflareWorkflowStep = {
	do(name: string, callback: () => Promise<string>): Promise<string>;
	do(name: string, config: CloudflareWorkflowStepConfig, callback: () => Promise<string>): Promise<string>;
	sleep(name: string, duration: number): Promise<void>;
	sleepUntil(name: string, timestamp: Date | number): Promise<void>;
	waitForEvent(
		name: string,
		options: { readonly type: string; readonly timeout?: number },
	): Promise<{ readonly payload: unknown; readonly timestamp: Date; readonly type: string }>;
};

export type CloudflareWorkflowEvent<P = CloudflareWorkflowPayload> = {
	readonly payload: Readonly<P>;
	readonly timestamp: Date;
	readonly instanceId: string;
};

export type CloudflareWorkflowPayload = {
	/** New instances separate adapter steps from workflow keys. Omit to replay the original journal. */
	readonly journalVersion?: 2;
	readonly managedOwnership?: true;
	readonly definitionRevision?: string;
	readonly workflow: string;
	readonly version?: number;
	readonly input: EngineJsonValue;
	readonly concurrencyKey?: string;
	readonly trace?: Readonly<Record<string, string>>;
	readonly parentRunId?: string;
	readonly parentClosePolicy?: "cancel" | "abandon";
};

export type CloudflareWorkflowsEngineOptions = {
	readonly ownership?: CloudflareOwnership;
	readonly binding: CloudflareWorkflowBinding<CloudflareWorkflowPayload>;
	readonly pollIntervalMs?: number;
	readonly childPollIntervalMs?: number;
};

export type CloudflareWorkflowHandlerOptions = {
	readonly ownership?: CloudflareOwnership;
	/** Opt into coordinator activity receipts over RPC. Direct coordinators advertise support; false disables it. */
	readonly activityChildReceipts?: boolean;
	readonly workflows: readonly WorkflowDefinition[];
	readonly activities: ActivityMap;
	readonly binding?: CloudflareWorkflowBinding<CloudflareWorkflowPayload>;
	readonly childPollIntervalMs?: number;
	readonly maxChildPollIntervalMs?: number;
	/** Optional default step timeout in milliseconds when StepOptions.timeoutMs is omitted. Defaults to 300000ms (5m); pass 0 to disable. */
	readonly defaultStepTimeoutMs?: number;

	readonly now?: () => number;
	readonly uuid?: () => string;
};

export type CloudflareWorkflowRunOverrides = {
	readonly binding?: CloudflareWorkflowBinding<CloudflareWorkflowPayload>;
	readonly activities?: ActivityMap;
};
