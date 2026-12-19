# packages/ai/src/telemetry.ts

[API index](../../README.md)

Source: [`packages/ai/src/telemetry.ts`](../../../../packages/ai/src/telemetry.ts).

## Symbol `AI_TELEMETRY_SCHEMA`

Kind: value.

[Source declaration](../../../../packages/ai/src/telemetry.ts#L62).

<details>
<summary>Declaration</summary>

```ts
declare const AI_TELEMETRY_SCHEMA: {
	readonly version: 1;
	readonly spans: {
		readonly "tome.ai.request": {
			readonly description: "Model request from authentication through its terminal result.";
			readonly parents: {
				readonly kind: "any";
			};
			readonly startAttributes: {
				readonly provider: {
					readonly type: "string";
					readonly description: "Provider ID.";
					readonly required: true;
				};
				readonly model: {
					readonly type: "string";
					readonly description: "Requested model ID.";
					readonly required: true;
				};
				readonly api: {
					readonly type: "string";
					readonly description: "API ID.";
					readonly required: true;
				};
				readonly reasoning: {
					readonly type: "string";
					readonly description: "Requested scalar reasoning level.";
					readonly required: false;
				};
			};
			readonly endAttributes: {
				readonly stop: {
					readonly type: "string";
					readonly description: "Normalized completion state.";
					readonly values: readonly ["pending", "stop", "length", "toolUse", "error", "aborted", "deferred"];
				};
				readonly "usage.input": {
					readonly type: "number";
					readonly description: "Uncached input tokens.";
				};
				readonly "usage.output": {
					readonly type: "number";
					readonly description: "Output tokens.";
				};
				readonly "usage.cache_read": {
					readonly type: "number";
					readonly description: "Tokens read from cache.";
				};
				readonly "usage.cache_write": {
					readonly type: "number";
					readonly description: "Tokens written to cache.";
				};
				readonly "cost.total": {
					readonly type: "number";
					readonly description: "Reported USD cost.";
				};
				readonly "response.id": {
					readonly type: "string";
					readonly description: "Response ID.";
					readonly cardinality: "high";
				};
			};
			readonly events: {
				readonly "tome.ai.first_chunk": {
					readonly description: "First delivered normalized event.";
					readonly attributes: {};
				};
				readonly "tome.ai.block": {
					readonly description: "Completed block metadata without content.";
					readonly attributes: {
						readonly type: {
							readonly type: "string";
							readonly description: "Block kind.";
							readonly values: readonly ["text", "thinking", "tool_call"];
							readonly required: true;
						};
						readonly index: {
							readonly type: "number";
							readonly description: "Block index.";
							readonly required: true;
						};
						readonly chars: {
							readonly type: "number";
							readonly description: "UTF-16 length.";
							readonly required: true;
						};
						readonly tool: {
							readonly type: "string";
							readonly description: "Tool name.";
							readonly required: false;
						};
					};
				};
			};
			readonly status: {
				readonly default: "ok";
				readonly errorWhen: "Error results use provider_error and at most 500 message characters; cancellation stays ok.";
			};
		};
		readonly "tome.ai.poll": {
			readonly parents: {
				readonly kind: "any";
			};
			readonly startAttributes: {
				readonly provider: {
					readonly type: "string";
					readonly description: "Provider ID.";
					readonly required: true;
				};
				readonly model: {
					readonly type: "string";
					readonly description: "Requested model ID.";
					readonly required: true;
				};
				readonly api: {
					readonly type: "string";
					readonly description: "API ID.";
					readonly required: true;
				};
				readonly reasoning: {
					readonly type: "string";
					readonly description: "Requested scalar reasoning level.";
					readonly required: false;
				};
			};
			readonly endAttributes: {
				readonly stop: {
					readonly type: "string";
					readonly description: "Normalized completion state.";
					readonly values: readonly ["pending", "stop", "length", "toolUse", "error", "aborted", "deferred"];
				};
				readonly "usage.input": {
					readonly type: "number";
					readonly description: "Uncached input tokens.";
				};
				readonly "usage.output": {
					readonly type: "number";
					readonly description: "Output tokens.";
				};
				readonly "usage.cache_read": {
					readonly type: "number";
					readonly description: "Tokens read from cache.";
				};
				readonly "usage.cache_write": {
					readonly type: "number";
					readonly description: "Tokens written to cache.";
				};
				readonly "cost.total": {
					readonly type: "number";
					readonly description: "Reported USD cost.";
				};
				readonly "response.id": {
					readonly type: "string";
					readonly description: "Response ID.";
					readonly cardinality: "high";
				};
			};
			readonly events: {
				readonly "tome.ai.first_chunk": {
					readonly description: "First delivered normalized event.";
					readonly attributes: {};
				};
				readonly "tome.ai.block": {
					readonly description: "Completed block metadata without content.";
					readonly attributes: {
						readonly type: {
							readonly type: "string";
							readonly description: "Block kind.";
							readonly values: readonly ["text", "thinking", "tool_call"];
							readonly required: true;
						};
						readonly index: {
							readonly type: "number";
							readonly description: "Block index.";
							readonly required: true;
						};
						readonly chars: {
							readonly type: "number";
							readonly description: "UTF-16 length.";
							readonly required: true;
						};
						readonly tool: {
							readonly type: "string";
							readonly description: "Tool name.";
							readonly required: false;
						};
					};
				};
			};
			readonly status: {
				readonly default: "ok";
				readonly errorWhen: "Error results use provider_error and at most 500 message characters; cancellation stays ok.";
			};
			readonly description: "One deferred-response poll.";
		};
	};
	readonly metrics: {
		readonly "tome.ai.request.duration": {
			readonly kind: "histogram";
			readonly description: "Request or poll duration.";
			readonly unit: "ms";
			readonly attributes: {
				readonly provider: {
					readonly type: "string";
					readonly description: "Provider ID.";
					readonly required: true;
				};
				readonly model: {
					readonly type: "string";
					readonly description: "Requested model ID.";
					readonly required: true;
				};
				readonly stop: {
					readonly type: "string";
					readonly description: "Normalized completion state.";
					readonly values: readonly ["pending", "stop", "length", "toolUse", "error", "aborted", "deferred"];
					readonly required: true;
				};
			};
		};
		readonly "tome.ai.first_chunk.duration": {
			readonly kind: "histogram";
			readonly description: "Time until the first event.";
			readonly unit: "ms";
			readonly attributes: {
				readonly provider: {
					readonly type: "string";
					readonly description: "Provider ID.";
					readonly required: true;
				};
				readonly model: {
					readonly type: "string";
					readonly description: "Requested model ID.";
					readonly required: true;
				};
			};
		};
		readonly "tome.ai.tokens": {
			readonly kind: "counter";
			readonly description: "Reported token usage, excluding unfinished polls.";
			readonly unit: "token";
			readonly attributes: {
				readonly provider: {
					readonly type: "string";
					readonly description: "Provider ID.";
					readonly required: true;
				};
				readonly model: {
					readonly type: "string";
					readonly description: "Requested model ID.";
					readonly required: true;
				};
				readonly kind: {
					readonly type: "string";
					readonly description: "Token category.";
					readonly values: readonly ["input", "output", "cache_read", "cache_write"];
					readonly required: true;
				};
			};
		};
		readonly "tome.ai.cost": {
			readonly kind: "counter";
			readonly description: "Reported cost, excluding unfinished polls.";
			readonly unit: "USD";
			readonly attributes: {
				readonly provider: {
					readonly type: "string";
					readonly description: "Provider ID.";
					readonly required: true;
				};
				readonly model: {
					readonly type: "string";
					readonly description: "Requested model ID.";
					readonly required: true;
				};
			};
		};
	};
};
```

</details>
