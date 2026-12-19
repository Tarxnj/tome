# packages/agent/src/activities/index.ts

[API index](../../../README.md)

Source: [`packages/agent/src/activities/index.ts`](../../../../../packages/agent/src/activities/index.ts).

## Symbol `createAgentActivities`

Kind: function.

[Source declaration](../../../../../packages/agent/src/activities/index.ts#L18).

```ts
export declare function createAgentActivities(options: CreateActivityHostOptions): {
	readonly host: ActivityHost;
	readonly activities: AgentActivityMap;
	close(): Promise<void>;
};
```

Referenced declarations: [`ActivityHost`](../runtime/activity-host.md#symbol-activityhost), [`AgentActivityMap`](../execution/workflow-steps.md#symbol-agentactivitymap), [`CreateActivityHostOptions`](../runtime/activity-host.md#symbol-createactivityhostoptions).
