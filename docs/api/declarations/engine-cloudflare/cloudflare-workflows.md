# packages/engine-cloudflare/src/cloudflare-workflows.ts

[API index](../../README.md)

Source: [`packages/engine-cloudflare/src/cloudflare-workflows.ts`](../../../../packages/engine-cloudflare/src/cloudflare-workflows.ts).

## Symbol `CloudflareWorkflowsEngine`

Kind: class.

[Source declaration](../../../../packages/engine-cloudflare/src/cloudflare-workflows.ts#L641).

```ts
export declare class CloudflareWorkflowsEngine implements DurableEngine {
	readonly buffersSignals = false;
	readonly validatesSignals = true;
	readonly supportsSignalBufferCallback = true;
	readonly durableStartIds = true;
	readonly canOwnConversation?: NonNullable<DurableEngine["canOwnConversation"]>;
	readonly taskGraphSource?: NonNullable<DurableEngine["taskGraphSource"]>;
	readonly startRunForOwner?: NonNullable<DurableEngine["startRunForOwner"]>;
	constructor(options: CloudflareWorkflowsEngineOptions);
	register(definitions: {
		readonly workflows: readonly WorkflowDefinition[];
		readonly activities: ActivityMap;
	}): void;
	startRun<I extends EngineJsonValue>(options: StartRunOptions<I>): Promise<{
		readonly runId: string;
		readonly created: boolean;
	}>;
	sendSignal<T extends EngineJsonValue>(request: SendSignalOptions<T>): Promise<"delivered" | "duplicate" | "not_found" | "closed">;
	getRun<R extends EngineJsonValue = EngineJsonValue>(runId: RunId<R>): Promise<{
		readonly status: "running";
	} | RunOutcome<R> | undefined>;
	waitForRun<R extends EngineJsonValue = EngineJsonValue>(runId: RunId<R>, signal?: AbortSignal): Promise<RunOutcome<R>>;
	cancelRun(runId: string): Promise<"cancelled" | "settled" | "not_found">;
	close(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `buffersSignals` | [Source](../../../../packages/engine-cloudflare/src/cloudflare-workflows.ts#L642) |
| `validatesSignals` | [Source](../../../../packages/engine-cloudflare/src/cloudflare-workflows.ts#L643) |
| `supportsSignalBufferCallback` | [Source](../../../../packages/engine-cloudflare/src/cloudflare-workflows.ts#L644) |
| `durableStartIds` | [Source](../../../../packages/engine-cloudflare/src/cloudflare-workflows.ts#L645) |
| `canOwnConversation` | [Source](../../../../packages/engine-cloudflare/src/cloudflare-workflows.ts#L649) |
| `taskGraphSource` | [Source](../../../../packages/engine-cloudflare/src/cloudflare-workflows.ts#L650) |
| `startRunForOwner` | [Source](../../../../packages/engine-cloudflare/src/cloudflare-workflows.ts#L651) |
| `constructor` | [Source](../../../../packages/engine-cloudflare/src/cloudflare-workflows.ts#L657) |
| `register` | [Source](../../../../packages/engine-cloudflare/src/cloudflare-workflows.ts#L688) |
| `startRun` | [Source](../../../../packages/engine-cloudflare/src/cloudflare-workflows.ts#L696) |
| `sendSignal` | [Source](../../../../packages/engine-cloudflare/src/cloudflare-workflows.ts#L768) |
| `getRun` | [Source](../../../../packages/engine-cloudflare/src/cloudflare-workflows.ts#L795) |
| `waitForRun` | [Source](../../../../packages/engine-cloudflare/src/cloudflare-workflows.ts#L801) |
| `cancelRun` | [Source](../../../../packages/engine-cloudflare/src/cloudflare-workflows.ts#L816) |
| `close` | [Source](../../../../packages/engine-cloudflare/src/cloudflare-workflows.ts#L831) |

Referenced declarations: [`ActivityMap`](../core/engine/durable-engine.md#symbol-activitymap), [`CloudflareWorkflowsEngineOptions`](workflow-bindings.md#symbol-cloudflareworkflowsengineoptions), [`DurableEngine`](../core/engine/durable-engine.md#symbol-durableengine), [`EngineJsonValue`](../core/engine/durable-engine.md#symbol-enginejsonvalue), [`RunId`](../core/engine/durable-engine.md#symbol-runid), [`RunOutcome`](../core/engine/durable-engine.md#symbol-runoutcome), [`SendSignalOptions`](../core/engine/durable-engine.md#symbol-sendsignaloptions), [`StartRunOptions`](../core/engine/durable-engine.md#symbol-startrunoptions), [`WorkflowDefinition`](../core/engine/durable-engine.md#symbol-workflowdefinition).

## Symbol `cloudflareWorkflowsEngineFactory`

Kind: value.

[Source declaration](../../../../packages/engine-cloudflare/src/cloudflare-workflows.ts#L837).

```ts
declare const cloudflareWorkflowsEngineFactory: import("@tome/core/engine").EngineFactory<CloudflareWorkflowsEngineOptions, CloudflareWorkflowsEngine>;
```

Referenced declarations: [`CloudflareWorkflowsEngine`](cloudflare-workflows.md#symbol-cloudflareworkflowsengine), [`CloudflareWorkflowsEngineOptions`](workflow-bindings.md#symbol-cloudflareworkflowsengineoptions), [`EngineFactory`](../core/engine/engine-factory.md#symbol-enginefactory).

## Symbol `createCloudflareWorkflowHandler`

Kind: function.

[Source declaration](../../../../packages/engine-cloudflare/src/cloudflare-workflows.ts#L256).

```ts
export declare function createCloudflareWorkflowHandler(options: CloudflareWorkflowHandlerOptions): (event: CloudflareWorkflowEvent<CloudflareWorkflowPayload>, step: CloudflareWorkflowStep, overrides?: CloudflareWorkflowRunOverrides) => Promise<EngineJsonValue>;
```

Referenced declarations: [`CloudflareWorkflowEvent`](workflow-bindings.md#symbol-cloudflareworkflowevent), [`CloudflareWorkflowHandlerOptions`](workflow-bindings.md#symbol-cloudflareworkflowhandleroptions), [`CloudflareWorkflowPayload`](workflow-bindings.md#symbol-cloudflareworkflowpayload), [`CloudflareWorkflowRunOverrides`](workflow-bindings.md#symbol-cloudflareworkflowrunoverrides), [`CloudflareWorkflowStep`](workflow-bindings.md#symbol-cloudflareworkflowstep), [`EngineJsonValue`](../core/engine/durable-engine.md#symbol-enginejsonvalue).

## Symbol `encodeCloudflareEventType`

Kind: function.

[Source declaration](../../../../packages/engine-cloudflare/src/cloudflare-workflows.ts#L76).

```ts
export declare function encodeCloudflareEventType(signal: string, key: string): string;
```
