# packages/engine-cloudflare/src/workflow-bindings.ts

[API index](../../README.md)

Source: [`packages/engine-cloudflare/src/workflow-bindings.ts`](../../../../packages/engine-cloudflare/src/workflow-bindings.ts).

## Symbol `CloudflareInstanceStatus`

Kind: type.

[Source declaration](../../../../packages/engine-cloudflare/src/workflow-bindings.ts#L4).

```ts
export type CloudflareInstanceStatus = {
	readonly status: "queued" | "running" | "paused" | "errored" | "terminated" | "complete" | "waiting" | "waitingForPause" | "rollingBack" | "unknown";
	readonly error?: {
		readonly name: string;
		readonly message: string;
	} | string;
	readonly output?: unknown;
};
```

## Symbol `CloudflareWorkflowBinding`

Kind: type.

[Source declaration](../../../../packages/engine-cloudflare/src/workflow-bindings.ts#L27).

```ts
export type CloudflareWorkflowBinding<P = CloudflareWorkflowPayload> = {
	get(id: string): Promise<CloudflareWorkflowInstance>;
	create(options?: {
		readonly id?: string;
		readonly params?: P;
	}): Promise<CloudflareWorkflowInstance>;
};
```

Referenced declarations: [`CloudflareWorkflowInstance`](workflow-bindings.md#symbol-cloudflareworkflowinstance), [`CloudflareWorkflowPayload`](workflow-bindings.md#symbol-cloudflareworkflowpayload).

## Symbol `CloudflareWorkflowEvent`

Kind: type.

[Source declaration](../../../../packages/engine-cloudflare/src/workflow-bindings.ts#L52).

```ts
export type CloudflareWorkflowEvent<P = CloudflareWorkflowPayload> = {
	readonly payload: Readonly<P>;
	readonly timestamp: Date;
	readonly instanceId: string;
};
```

Referenced declarations: [`CloudflareWorkflowPayload`](workflow-bindings.md#symbol-cloudflareworkflowpayload).

## Symbol `CloudflareWorkflowHandlerOptions`

Kind: type.

[Source declaration](../../../../packages/engine-cloudflare/src/workflow-bindings.ts#L79).

```ts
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
```

Referenced declarations: [`ActivityMap`](../core/engine/durable-engine.md#symbol-activitymap), [`CloudflareOwnership`](conversation-ownership.md#symbol-cloudflareownership), [`CloudflareWorkflowBinding`](workflow-bindings.md#symbol-cloudflareworkflowbinding), [`CloudflareWorkflowPayload`](workflow-bindings.md#symbol-cloudflareworkflowpayload), [`WorkflowDefinition`](../core/engine/durable-engine.md#symbol-workflowdefinition).

## Symbol `CloudflareWorkflowInstance`

Kind: type.

[Source declaration](../../../../packages/engine-cloudflare/src/workflow-bindings.ts#L20).

```ts
export type CloudflareWorkflowInstance = {
	readonly id: string;
	status(): Promise<CloudflareInstanceStatus>;
	sendEvent(options: {
		readonly type: string;
		readonly payload: unknown;
	}): Promise<void>;
	terminate(): Promise<void>;
};
```

Referenced declarations: [`CloudflareInstanceStatus`](workflow-bindings.md#symbol-cloudflareinstancestatus).

## Symbol `CloudflareWorkflowPayload`

Kind: type.

[Source declaration](../../../../packages/engine-cloudflare/src/workflow-bindings.ts#L58).

```ts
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
```

Referenced declarations: [`EngineJsonValue`](../core/engine/durable-engine.md#symbol-enginejsonvalue).

## Symbol `CloudflareWorkflowRunOverrides`

Kind: type.

[Source declaration](../../../../packages/engine-cloudflare/src/workflow-bindings.ts#L95).

```ts
export type CloudflareWorkflowRunOverrides = {
	readonly binding?: CloudflareWorkflowBinding<CloudflareWorkflowPayload>;
	readonly activities?: ActivityMap;
};
```

Referenced declarations: [`ActivityMap`](../core/engine/durable-engine.md#symbol-activitymap), [`CloudflareWorkflowBinding`](workflow-bindings.md#symbol-cloudflareworkflowbinding), [`CloudflareWorkflowPayload`](workflow-bindings.md#symbol-cloudflareworkflowpayload).

## Symbol `CloudflareWorkflowStep`

Kind: type.

[Source declaration](../../../../packages/engine-cloudflare/src/workflow-bindings.ts#L41).

```ts
export type CloudflareWorkflowStep = {
	do(name: string, callback: () => Promise<string>): Promise<string>;
	do(name: string, config: CloudflareWorkflowStepConfig, callback: () => Promise<string>): Promise<string>;
	sleep(name: string, duration: number): Promise<void>;
	sleepUntil(name: string, timestamp: Date | number): Promise<void>;
	waitForEvent(name: string, options: {
		readonly type: string;
		readonly timeout?: number;
	}): Promise<{
		readonly payload: unknown;
		readonly timestamp: Date;
		readonly type: string;
	}>;
};
```

Referenced declarations: [`CloudflareWorkflowStepConfig`](workflow-bindings.md#symbol-cloudflareworkflowstepconfig).

## Symbol `CloudflareWorkflowStepConfig`

Kind: type.

[Source declaration](../../../../packages/engine-cloudflare/src/workflow-bindings.ts#L32).

```ts
export type CloudflareWorkflowStepConfig = {
	readonly retries?: {
		readonly limit: number;
		readonly delay: number;
		readonly backoff?: "constant" | "linear" | "exponential";
	};
	readonly timeout?: number;
};
```

## Symbol `CloudflareWorkflowsEngineOptions`

Kind: type.

[Source declaration](../../../../packages/engine-cloudflare/src/workflow-bindings.ts#L72).

```ts
export type CloudflareWorkflowsEngineOptions = {
	readonly ownership?: CloudflareOwnership;
	readonly binding: CloudflareWorkflowBinding<CloudflareWorkflowPayload>;
	readonly pollIntervalMs?: number;
	readonly childPollIntervalMs?: number;
};
```

Referenced declarations: [`CloudflareOwnership`](conversation-ownership.md#symbol-cloudflareownership), [`CloudflareWorkflowBinding`](workflow-bindings.md#symbol-cloudflareworkflowbinding), [`CloudflareWorkflowPayload`](workflow-bindings.md#symbol-cloudflareworkflowpayload).
