# packages/agent/src/telemetry.ts

[API index](../../README.md)

Source: [`packages/agent/src/telemetry.ts`](../../../../packages/agent/src/telemetry.ts).

## Symbol `AGENT_TELEMETRY_SCHEMA`

Kind: value.

[Source declaration](../../../../packages/agent/src/telemetry.ts#L16).

<details>
<summary>Declaration</summary>

```ts
declare const AGENT_TELEMETRY_SCHEMA: {
	readonly version: 1;
	readonly spans: {
		readonly "tome.agent.submit": {
			readonly description: "Admit a submission to a conversation.";
			readonly parents: {
				readonly kind: "any";
			};
			readonly startAttributes: {
				readonly "conversation.id": {
					readonly type: "number";
					readonly description: "Conversation ID.";
					readonly required: true;
				};
				readonly "submission.type": {
					readonly type: "string";
					readonly description: "Submission type.";
					readonly required: true;
				};
			};
			readonly endAttributes: {
				readonly "run.id": {
					readonly type: "string";
					readonly description: "Run admitted by this submission, when available.";
				};
				readonly "submission.id": {
					readonly type: "number";
					readonly description: "Allocated submission ID.";
				};
				readonly result: {
					readonly type: "string";
					readonly description: "Admission result action.";
				};
			};
			readonly status: {
				readonly default: "ok";
				readonly errorWhen: "Submission admission threw an error.";
			};
		};
		readonly "tome.agent.step": {
			readonly description: "Execute one named agent activity step.";
			readonly parents: {
				readonly kind: "any";
			};
			readonly startAttributes: {
				readonly "run.id": {
					readonly type: "string";
					readonly description: "Workflow run ID.";
					readonly required: true;
				};
				readonly "step.key": {
					readonly type: "string";
					readonly description: "Deterministic step key.";
					readonly required: true;
				};
				readonly activity: {
					readonly type: "string";
					readonly description: "Activity handler name.";
					readonly required: true;
				};
				readonly attempt: {
					readonly type: "number";
					readonly description: "Attempt number.";
					readonly required: true;
				};
			};
			readonly endAttributes: {};
			readonly status: {
				readonly default: "ok";
				readonly errorWhen: "Activity step threw an error.";
			};
		};
	};
	readonly metrics: {
		readonly "tome.agent.steps": {
			readonly kind: "counter";
			readonly description: "Count of executed agent activity steps.";
			readonly unit: "step";
			readonly attributes: {
				activity: {
					readonly type: "string";
					readonly description: "Activity handler name.";
					readonly required: true;
				};
				outcome: {
					readonly type: "string";
					readonly description: "Activity execution outcome.";
					readonly values: readonly ["ok", "error"];
					readonly required: true;
				};
			};
		};
		readonly "tome.agent.step.duration": {
			readonly kind: "histogram";
			readonly unit: "ms";
			readonly description: "Duration of executed agent activity steps.";
			readonly attributes: {
				activity: {
					readonly type: "string";
					readonly description: "Activity handler name.";
					readonly required: true;
				};
				outcome: {
					readonly type: "string";
					readonly description: "Activity execution outcome.";
					readonly values: readonly ["ok", "error"];
					readonly required: true;
				};
			};
		};
	};
};
```

</details>
