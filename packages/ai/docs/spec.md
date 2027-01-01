# AI contracts

This reference describes model collections, request data, authentication, and resource ownership. The [package overview](../README.md) introduces the entry points.

## Model collections

`createModels(options)` creates an isolated, mutable provider collection. The optional `credentials`, `modelsStore`, and `authContext` dependencies belong to that collection. The defaults store credentials and model overlays in memory.

| Operation                                                                               | Result                                                                                     |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `setProvider(provider)`                                                                 | Registers or replaces a provider and supersedes its pending catalog refresh.               |
| `deleteProvider(id)`, `clearProviders()`                                                | Removes registrations and supersedes their pending refreshes.                              |
| `getProvider(id)`, `getProviders()`                                                     | Reads provider registrations.                                                              |
| `getModel(provider, id)`, `getModels(provider?)`                                        | Reads chat models without checking credentials or fetching a catalog.                      |
| `getModelOfType(type, provider, id)`, `getModelsOfType(type, provider?)`                | Reads image, classifier, or chat models.                                                   |
| `getAllModels(provider?)`                                                               | Reads every model type.                                                                    |
| `getAvailable(provider?, options?)`                                                     | Checks authentication and returns available chat models.                                   |
| `getAvailableOfType(type, provider?, options?)`, `getAllAvailable(provider?, options?)` | Checks authentication for the selected model types.                                        |
| `checkAuth(provider, options?)`                                                         | Reports the selected authentication type and source.                                       |
| `getAuth(providerOrModel, overrides?)`                                                  | Resolves credentials, request headers, environment values, and any authenticated base URL. |
| `login(provider, type, interaction, options?)`                                          | Runs a supported API-key or OAuth login and saves the credential.                          |
| `logout(provider, options?)`                                                            | Deletes the stored credential.                                                             |
| `refresh(options?)`                                                                     | Restores stored catalog overlays and optionally fetches fresh overlays.                    |
| `stream(model, context, options?)`, `complete(model, context, options?)`                | Uses the options for the model's API.                                                      |
| `streamSimple(model, context, options?)`, `completeSimple(model, context, options?)`    | Uses shared reasoning and tool-choice options.                                             |
| `streamDeferred(model, handle, options?)`, `fetchDeferred(model, handle, options?)`     | Retrieves a deferred request through a supporting provider.                                |
| `cancelDeferred(model, handle, options?)`                                               | Cancels a deferred request through a supporting provider.                                  |
| `generateImages(model, context, options?)`                                              | Returns generated text and image content.                                                  |
| `classify(model, context, options?)`                                                    | Returns answers to structured classifier questions.                                        |

A missing model lookup returns `undefined`. A missing provider, unsupported operation, or authentication failure has its own error path. A registered model is not evidence that credentials or a remote service are available.

A provider created with `createProvider()` uses its original provider ID for stored and fetched catalogs. It skips rows with missing identifiers, unknown model types or a different provider ID. Replacing a provider while its stored catalog is loading prevents the superseded refresh from starting a network fetch. Abort handlers see the updated registrations even during a multi-provider refresh.

## Streams and results

`parseStreamingJson()` returns `unknown` by default. A complete root can be a scalar or `null`. An incomplete value may yield an empty object. Check the shape before reading fields. An explicit type argument to this helper or `parseJsonWithRepair()` is a caller assumption. Use `parseToolCallArguments()` to require an object and report malformed tool input.

A chat stream is an async iterable with a `result()` method. Completion methods return that final result directly. Lazy adapters settle on the first terminal event. Cancelling while an adapter loads ends the request without dispatching it. Cancelling a live lazy stream settles the caller with the partial reply even if the underlying provider takes longer to stop.

tome messages and Anthropic SSE adapters cancel an unfinished response body and release its reader lock after a terminal frame, a parsing failure, an observer failure or cancellation.

OpenAI and Azure Responses finish at the first completed or incomplete response. A final text or refusal part supplies any missing suffix of its streamed text. A complete message can still replace that text. An explicit `onProviderStreamEvent` observer keeps reading trailing diagnostics until the stream closes. Later frames cannot replace the answer. A failed response retains its ID and reported usage when available. This includes a terminal `response.failed` on the Codex transport, with the same service-tier pricing as a completed response.

If a response callback fails before parsing begins, the tome, Anthropic, OpenAI, Mistral, Google, Vertex, Google Interactions and shared JSON image and classifier transports cancel that response body. Cleanup can finish after the terminal result settles. A cleanup failure preserves the original result or error.

The `cancelStream` helper in `@tome/ai/utils/abort` requests cancellation without waiting for the remote peer. For a locked stream, pass its reader. The caller still owns the reader lock. An absent stream or a stream locked by another reader is left alone.

The HTTP chat adapters and shared JSON transport stop waiting for headers when the caller cancels. If a custom fetch delivers a response later, the adapter cancels its body. A pending error-body read also responds to cancellation. Cancellation also stops waiting for pending `onResponse` and `onProviderStreamEvent` callbacks. The callbacks can continue running. A remote service may have already processed the request.

```ts
import { createModels, fauxAssistantMessage, fauxProvider } from "@tome/ai";

const scripted = fauxProvider();
scripted.setResponses([fauxAssistantMessage("Ready.")]);
const models = createModels();
models.setProvider(scripted.provider);
const stream = models.streamSimple(scripted.getModel(), {
	messages: [{ role: "user", content: "Hello", timestamp: 1 }],
});
for await (const event of stream) {
	if (event.type === "text_delta") process.stdout.write(event.delta);
}
const response = await stream.result();
if (response.stopReason === "error" || response.stopReason === "aborted") {
	throw new Error(response.errorMessage ?? response.stopReason);
}
```

The scripted provider streams at most 128 deltas per content block by default. Each delta carries a snapshot, so a large file stays practical to replay in a test. Set `tokenSize` to request specific chunk sizes instead. Streaming preserves Unicode surrogate pairs and the complete tool input.

The event types are `start`, `text_start`, `text_delta`, `text_end`, `thinking_start`, `thinking_delta`, `thinking_end`, `toolcall_start`, `toolcall_delta`, `toolcall_end`, `done`, and `error`. Partial events carry the current assistant message. Tool argument deltas can contain incomplete JSON. Execute tools only after parsing and validating a completed call.

Read partial content when handling the event. Providers can mutate the same message and content blocks later. Copy values that must stay unchanged. Tool argument parsers retain their input separately from the public draft until finalization.

Duplicating a provisional Chat Completions tool block causes an error result after its first finalization. It does not publish a second tool-end event.

`ToolCallArgumentsStream` consumes argument fragments without reparsing the complete string on each fragment. It exposes immutable previews and incremental `set` or `append` changes. `StreamingJsonParser` provides the lower-level parser. Only the final, validated call may run. Numeric literals outside the finite JavaScript range are omitted from partial values. On completion, `parseToolCallArguments` returns an empty argument object with `argumentsError` for an invalid value, including a nonfinite number inside a nested array.

Final chat reasons are `stop`, `length`, `toolUse`, `error`, `aborted`, and `deferred`. An error result can retain partial content. Inspect the final reason before treating a response as successful. The assistant message also carries usage, cost estimates, provider identity, and optional response diagnostics.

Chat Completions emits refusal text as `text_delta` events and keeps it in the assistant message. The provider's finish reason still determines the result. A `content_filter` finish returns an error with any text received so far.

OpenRouter Chat Completions retains a nonempty `native_finish_reason` across stream frames, even when it arrives after `finish_reason`. When it differs from the normalized `finish_reason`, `rawStopReason` contains both values separated by a period. Error messages also include the native reason after their existing diagnostic. The normalized `stopReason` is unchanged. Other providers ignore this field unless their base URL identifies OpenRouter.

## Transcripts and tools

`Context` contains `messages` and optional initial `systemPrompt` and `tools`. Messages use the `system`, `user`, `assistant`, and `toolResult` roles. Text, images, signed thinking, tool calls, and tool results remain structured content.

When moving a conversation between models, keep the original tool-call IDs on results. The adapter pairs each result with its original call before translating IDs for the destination. A result that matches only a translated ID is ignored.

`normalizeContext()` converts the initial prompt and declarations into a `TranscriptContext`. Later system messages can add text, replace named sections, and add or remove tool declarations. A transport preserves those updates in place when its model capabilities permit them. Other transports replay the current combined prompt and tool set.

`resolveTranscriptTools(messages, support)` separates top-level declarations from changes kept in the transcript. `"none"` sends the current tools at the top level. `"additions"` folds changes through the last removal or repeated name, then keeps later additions in place. `"changes"` leaves the top-level list empty and declares every tool in place, including the initial tools. `foldedSystemMessages` counts the system messages already represented by the top-level list.

Responses transports that support system updates and `additional_tools` use `"changes"`. Later declarations replace earlier definitions. Removal notices tell the model which tools it must stop calling, because the wire format cannot remove declarations. Later updates repeat the names still unavailable. Restoring a tool removes its name from that notice. Synthetic tool search and supported Chat Completions tool messages use `"additions"`, so later loads preserve the cached prefix after a removal.

A `Tool` contains `name`, `description`, and a TypeBox `parameters` schema. Parameter schemas must be objects. The AI package describes calls. The application executes tools and appends their results. `validateToolArguments()` checks and coerces arguments against the declaration.

Non-strict Anthropic tools preserve an explicit `additionalProperties` policy, including a schema for extra arguments. Local definitions remain available to property references. Unsupported root schema combinators are omitted.

### Read structured input outside a tool call

`createInputValidator(schema, options)` from `@tome/ai/utils/validation` prepares a reusable reader. Supply a JSON schema as data or use TypeBox's JSON builders. Choose draft `"7"`, `"2019-09"` or `"2020-12"`. When `draft` is absent, the reader follows a declared `$schema` and otherwise defaults to 2020-12. It rejects malformed schemas and contradictory draft selections. Use `documents` to supply other schemas by absolute URI. The reader resolves their references locally and never fetches them. An unresolved reference fails that branch. It rejects duplicate identifiers and invalid document addresses when you create the reader.

A string `format` is descriptive by default. Set `assertFormats: true` to check recognized formats. For example, a form can use `format: "email"` to suggest a keyboard and let the server enforce that format on submission. The standalone reader leaves tool argument validation unchanged.

```ts
import { createInputValidator } from "@tome/ai/utils/validation";

const page = createInputValidator(
	{ type: "object", required: ["page"], properties: { page: { type: "integer", minimum: 1 } } },
	{ coerce: true },
);
const form = { page: "42" };
page.check(form); // false
page.read(form); // { page: 42 }
```

`check` always checks the original JSON value strictly. `read` returns a detached value or throws with the failed fields. Both reject non-JSON data. The reader prepares local references and uses interpreted validation without generating code. It keeps its own schema snapshot. Choose `coerce: true` only when tool conversion rules are wanted. They can drop optional nulls and truncate fractional numbers for integer fields. Leave conversion disabled for authorization and normal API requests.

The following reader resolves a relative reference from its own document. Changing the supplied schema after construction leaves this reader unchanged.

```ts
const address = createInputValidator(
	{ $id: "https://example.test/forms/user", $ref: "address" },
	{
		documents: { "https://example.test/forms/address": { type: "string", format: "email" } },
		assertFormats: true,
	},
);
address.check("name@example.test"); // true
address.check("draft"); // false
```

A linked document can declare its own draft. Documents without a declaration inherit the input draft. Draft 7 supports tuple items and `dependencies`. Prefer `dependentRequired` and `dependentSchemas` in newer schemas. For a partially migrated form, `legacyDependencies: true` also evaluates `dependencies` in the newer drafts.

A supplied 2019-09 or 2020-12 meta-schema can select standard vocabularies. Give it a matching absolute `$id`, declare the core vocabulary and provide its dependencies in `documents`. Unknown optional vocabularies are ignored. A required unsupported vocabulary stops preparation. A dialect that requires format assertions enforces them even when `assertFormats` is omitted. An unknown format in such a dialect stops preparation too.

The reader checks JSON values already parsed by JavaScript. Use strings for identifiers or decimals that must preserve digits beyond JavaScript number precision. The reader leaves encoded content as text. Check the decoded value separately when needed. A value that exceeds the recursion limit fails `check` and causes `read` to throw.

### Tool argument conversion

Validation copies the arguments. Before conversion, it removes optional properties set to `null` if their declarations reject `null`. It skips this removal for properties declared with `$ref`. This step visits declared containers without following references or entering alternative branches. For example, a nested optional string behind a reference can convert from `null` to `"null"`.

Validation converts structural values, then coerces explicitly declared primitive types. Serialized JSON schemas retain these conversions for pattern properties, tuple prefixes and extra items with an `items` or `additionalItems` schema. Matching union values remain unchanged. Invalid converted values raise a validation error.

Numeric, boolean and string values can convert to `bigint`. A JSON `null` can convert to `undefined` when the schema requires it. These conversions leave the original transcript values intact. Validation reads an object's own fields; inherited methods do not count as arguments.

Recursive alternatives reuse completed conversions and diagnostics for the same schema and value. An active conversion does not enter itself again. Large enum schemas use interpreted validation if their generated validator exceeds the compiler's stack.

String `pattern` constraints use Unicode regular expressions when valid. Legacy
escapes fall back to regular expressions without Unicode mode. This preserves
their UTF-16 matching behavior and the original pattern in diagnostics. The
compiled copy can contain a `RegExp`; the caller's JSON schema stays unchanged.
`patternProperties` uses the same fallback. For a legacy property pattern,
validation tests the actual input names first, then checks an equivalent set of
exact names in a private schema copy. This preserves overlapping constraints,
references and evaluated-property tracking. Each call uses its own names, so a
previous call cannot restrict later inputs. Schemas without legacy property
patterns keep cached compiled validation. Conversion and diagnostics use the
same Unicode-first matching rule for property names.

`$ref` can name a JSON Pointer, an anchor or an embedded schema. Relative references use the enclosing `$id`. Each schema resource has its own anchors. Validation uses only the supplied schema and never fetches a URI. IDs in examples and extension metadata do not register schemas.

Conversion and validation follow the same references. Constraints beside each `$ref` still apply. Reference fragments decode URI escapes before JSON Pointer escapes. An unresolved or malformed reference rejects values at that field and names the reference in the diagnostic. An absent optional field does not fail because its reference is unresolved.

Type errors name the expected and received types. Each missing required field has its own diagnostic. Paths use decoded property names separated by dots. The error ends with the original arguments as formatted JSON, so callers can inspect what the model supplied before conversion.

Constraint errors explain bounds and allowed values. A failing union reports the branch selected by a distinct constant tag, or the branch declaring most of the supplied fields, with the deepest first failure breaking ties. Depth counts path segments. If depth also ties, the earlier branch wins. Invalid declared fields appear before unknown fields in the same object.

`StringEnum` from `@tome/ai/utils/string-enum` creates a typed string schema with an `enum` array. Use it with providers that do not accept `anyOf` and `const` enum encodings. It accepts optional `description` and `default` fields.

Constrained sampling accepts JSON-schema preferences or grammar variants. JSON-schema strictness is `prefer` or `require`. Grammar formats are `openai_lark` and `openai_regex`. Support depends on the transport and model metadata.

Mistral waits up to 60 seconds by default for headers, the response callback and any HTTP error body on each attempt. Set a positive `timeoutMs` to change that deadline. The timer stops before the first successful stream event. A cancelled stream preserves the content received so far.

Mistral retries eligible HTTP errors before streaming when `maxRetries` is positive. Each attempt sends the same payload and reports its response through `onResponse`. A failure while reading the stream preserves partial output and ends the request.

Mistral sends ordinary function schemas unless the model sets `compat.supportsStrictMode` to `true`. Without that capability, a preferred strict schema keeps its optional fields optional. A required strict schema fails before the request is sent. Enabling the capability permits strict sampling and its schema conversion.

Google and Vertex detect Gemini version 3 or later anywhere in the model ID, including IDs with a host prefix. These models send tool-call IDs and keep tool-result images inside function responses. Gemini aliases without a version use named thinking levels, tool-call IDs and strict sampling when their `thinkingLevelMap` declares effort levels. Setting `compat.supportsStrictMode` overrides strict-tool detection in either direction. Leave it unset to detect support from the model ID and effort map, or set it to `true` for a custom alias that supports `VALIDATED` tool calling. This switch does not change image routing or tool-call ID detection.

Google AI Ultra uses ordinary tool schemas for `prefer` and rejects `require` before sending the request. A streamed function call requires a nonempty tool name. Initial arguments must be a JSON object with finite numbers.

A strict schema needs a type, a supported `anyOf`, or an `enum` at every node. An empty schema, an untyped value, or `const` alone makes `prefer` use ordinary tool sampling. With `require`, conversion fails before the request is sent. An enum without a type can still use strict sampling.

Google's optional legacy `parameters` conversion removes schema meta-declarations recursively. It copies fields by ordinary JavaScript assignment, so `__proto__` changes the copied object's prototype instead of becoming an own property. Mistral's schema copy uses the same assignment rule. Google's default `parametersJsonSchema` conversion keeps property names intact. It sends string and numeric `const` values as single-value enums when the schema has no `enum`. The caller's schema stays unchanged.

## Request options

The retry classifier treats a closed provider or proxy connection as a transient error. It also recognizes complete socket error codes such as `ECONNRESET`, `ECONNABORTED`, `ECONNREFUSED`, `ETIMEDOUT` and `EPIPE`, and a connection reset by the peer. A code embedded in a longer identifier does not match. Account, quota and billing limits take precedence, even when the same message also mentions a closed connection. Callers still apply their retry policy and attempt limit.

Provider messages containing `rate increased too quickly` also permit retry. Quota and billing failures still take precedence.

Google and Vertex distinguish prompt-policy blocks from incomplete streams. A block includes its reason, optional explanation and named safety ratings. An incomplete stream reports how many chunks arrived. Policy blocks do not become transient retry errors merely because no finish reason arrived.

Google and Vertex send supported `xhigh` thinking as `XHIGH` on models with named thinking levels, including Gemini 4 Hydrogen and Neon. Model mappings also accept `XHIGH`. For token-budget models, `xhigh` uses the `high` budget and its custom override. Both APIs use a 512-token minimum for Gemini 2.5 Flash-Lite, 128 for Flash and Pro, and the same low, medium and high defaults. An unrecognized budget model uses the provider's dynamic budget (`-1`).

The Google finish reasons `MISSING_THOUGHT_SIGNATURE`, `MALFORMED_RESPONSE`, `ESCALATION`, `PUP_LIMITED_DISABLED` and `MODEL_ARMOR` end the response with an error. Their raw reason is retained.

The legacy ChatGPT WebSocket connection-lifetime error is retryable, including its `websocket_connection_limit_reached` code. A generic connection-limit message is not. A retry after streaming starts issues a fresh request; it cannot continue the interrupted response. Durable retains the failed attempt in history, excludes it from the next model context and preserves earlier completed tool results.

Transient failures also include HTTP 525, queue admission limits, Anthropic-style `api_error` frames, empty provider replies and interrupted generation. Temporary provider unavailability is retryable; a plain routing failure is not. Quota and billing failures still stop retries. A completed retry delay removes its abort listener.

Adapters using the shared request retry policy and legacy ChatGPT accept `maxRetryDelayMs` as a finite, nonnegative limit on server-requested waits. The default is 60,000 milliseconds; zero disables that cap. A larger server hint fails rather than shortening the wait. This limit does not cap ordinary fallback backoff. Accepted waits longer than the JavaScript timer range use successive timers and remain cancellable between them. Bedrock delegates request retries to its SDK.

Cancelling `retryAssistantCall` during `onRetryScheduled`, backoff or `onRetryAttemptStart` skips the next request. The helper reports the interrupted attempt once through `onRetryFinished` and returns an aborted message. A pending scheduling or start callback can finish later.

An OpenRouter `stop` with no visible text or tool call becomes a retryable error when its native finish reason is `MALFORMED_RESPONSE`, matched without case sensitivity. Thinking alone is not visible output. Other native reasons retain the normalized stop status and remain available in diagnostics. Other providers keep their ordinary finish handling.

| Option                                       | Purpose                                                                                                          |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `signal`                                     | Cancels a request.                                                                                               |
| `apiKey`, `env`, `headers`                   | Supplies authentication and request configuration.                                                               |
| `fetch`                                      | Supplies the HTTP implementation on supporting adapters. Bedrock rejects custom implementations.                 |
| `timeoutMs`, `maxRetries`, `maxRetryDelayMs` | Configures transport timeout and retry behavior.                                                                 |
| `onPayload`                                  | Observes the serialized request and can return a replacement payload.                                            |
| `onResponse`                                 | Receives response status and available headers for each received HTTP response, including failed retry attempts. |
| `onProviderStreamEvent`                      | Observes raw chat-stream events on supporting transports.                                                        |
| `temperature`, `samplingParams`, `maxTokens` | Configures generation.                                                                                           |
| `transport`, `websocketConnectTimeoutMs`     | Selects a supported stream transport and connection timeout.                                                     |
| `cacheRetention`, `sessionId`                | Controls supported cache and session-affinity behavior.                                                          |
| `disableContinuation`                        | Sends a complete request without consuming or updating a session's continuation checkpoint.                      |
| `telemetry`, `metadata`                      | Supplies a callback span and provider metadata.                                                                  |
| `identity`                                   | Overrides the client's user agent, version and attribution for a request.                                        |

Simple requests also accept `reasoning`, `toolChoice`, `thinkingBudgets`, and `deferred`. API-specific options expose provider controls without making them shared requirements. The API option types are exported from the package root.

Successful response callbacks run before the adapter consumes the stream. Classifier callbacks also run before reading the body, including a body that fails or contains invalid JSON. Google and Vertex report successful response headers. Google SDK errors provide a status without headers. A connection failure before a response has no HTTP status to report.

If `onResponse` throws an error after a successful HTTP response, the transport stops without repeating the request. Chat adapters record a `response_observer_failure` diagnostic. The assistant retry policy treats that failure as terminal even if the callback's error message contains a transient HTTP status.

Sampling keys merge in this order: model defaults, defaults for the effective thinking level, then request keys. A model's supported thinking levels determine the effective level. An explicit request temperature remains a separate option; a sampling key with the same name can override it in an OpenAI-compatible request body.

Shared output budgeting leaves room for the estimated input and a tokenizer margin. The margin is the larger of 4,096 tokens and 15% of the input estimate. If that would leave fewer than 32,768 output tokens, the helper uses the fixed margin and caps output at 32,768 tokens. A positive caller cap still applies. A model with no positive context limit keeps the requested cap, with a minimum of one token.

For APIs with budget-based thinking, the default budgets are 1,024 tokens for `minimal`, 2,048 for `low`, 8,192 for `medium`, and 16,384 for `high`. `xhigh` and `max` use the high budget in this helper. A custom budget overrides its level. Without an explicit answer cap, thinking shares the model's output ceiling. With a cap, the helper adds the thinking budget and limits the total to the model ceiling. If thinking would fill that total, the helper reduces the budget to leave 1,024 answer tokens, or to zero when the total is smaller.

Azure configuration prefers an explicit base URL, a request environment base URL, a resource name, then the model base URL. Supported Azure root endpoints normalize to `/openai/v1`. That normalization removes the query; a custom proxy path and query remain intact. API version defaults to `v1`. Deployment selection prefers `azureDeploymentName`, then the last valid matching `model-id=deployment` pair in `AZURE_OPENAI_DEPLOYMENT_NAME_MAP`, then the model ID. Missing or invalid endpoint configuration fails before a provider request.

OpenAI and Azure Responses and Chat Completions limit `prompt_cache_key` to 64 Unicode code points, including string overrides in `samplingParams`. They omit the key when `cacheRetention` is `"none"` or `compat.promptCacheKeyMode` is `"disabled"`. Session-affinity headers depend on the active API and supplied session ID.

Anthropic and Bedrock check the strict tools that remain after `onPayload`. Before streaming starts, a recognized validation error can trigger one [strict-tool fallback](tool-constraints.md#when-a-provider-rejects-a-strict-tool) even with `maxRetries: 0`. Anthropic requires an HTTP 400 `invalid_request_error`. Bedrock requires a `ValidationException` with status 400 or no reported status. Keyword errors must include `not a JSON Schema keyword` and identify a preferred tool by its outgoing name in `tools.<name>.input_schema`. The retry uses ordinary sampling for preferred tools and keeps required tools strict.

An Anthropic `schema_enforcement_failed` stop returns a retryable error with the raw reason and final usage. The adapter does not replay the stream. If the request included a preferred strict tool, a completed, uncancelled stream marks the session for fallback.

`withClientIdentity(models, identity)` supplies identity defaults while forwarding the model registry's operations. Request identity fields override those defaults. The wrapper preserves a mutable registry's registration methods and reads each mutation method when it is called. A read-only registry stays read-only.

`ClientAttribution` requires a string `url` for compatibility with existing callers. An empty URL omits OpenRouter's optional `HTTP-Referer` header. The default `TOME_ATTRIBUTION` uses this form and still supplies client-name headers for OpenRouter, NVIDIA and OpenCode. A caller-supplied URL is preserved. Attribution does not replace authentication or session headers. `attribution: null` disables application attribution, and explicit request headers still take precedence through both model collections and the compatibility entry point.

The wrapper copies own enumerable request options. A data property named `__proto__` stays data and does not supply inherited request settings.

The legacy ChatGPT adapter resolves client identity once per request. A WebSocket attempt and its HTTP fallback use the same identity headers.

The OpenAI and Azure Responses adapters accept `reasoningEffort: "none"` to disable effort, even when a summary is requested. Without a level, requesting a summary selects medium effort. A summary of `null` stays null when the request specifies an active level. The model's `thinkingLevelMap.off` can replace the disabled value or omit it with `null`.

Both adapters omit `prompt_cache_key` when `cacheRetention` is `"none"` and omit `max_output_tokens` when `compat.supportsMaxOutputTokens` is false.

The legacy ChatGPT adapter sends an initial system prompt as the leading developer item in `input`. It does not send top-level `instructions` or invent a prompt when none was supplied. This keeps the system prompt before later turns when the backend builds the prompt cache.

Chat Completions selects compatibility defaults by provider ID and the hostname in `baseUrl`. Names in the path or query have no effect. For example, a custom provider at `https://relay.example/api.openai.com/v1` gets system-role instructions. For reasoning models, the `openai` provider or the `api.openai.com` host enables developer-role instructions by default. Set `compat.supportsDeveloperRole` to override that choice. Models without reasoning use the system role.

The deprecated `compat.thinkingFormat: "ant-ling"` value remains valid in saved model settings. It selects the same `thinking.type` encoding as `"deepseek"`, including an explicit disabled value when thinking is off. New configurations should use `"deepseek"`.

The legacy ChatGPT models with `compat.supportsMidConvoEffort` use the earliest retained reply from the requested model to reconstruct their initial request effort. Without such a reply, the current selection becomes the baseline. Only later level changes add `configuration_update` input items. Replies retain the resolved effort in `providerThinkingLevel`. Removing that history establishes a new baseline. Simple requests map an omitted reasoning choice to the model's off level. A null off mapping omits reasoning. Models without the capability keep the effort in the request field. Public OpenAI and Azure request-level effort rules remain unchanged.

In Chat Completions, an explicit call ID identifies a streaming tool call. When a later fragment omits the ID, the parser uses the most recent call associated with its index. An ID can arrive after the first arguments. Tool argument previews are incomplete until the call ends.

A Responses stream must keep each tool call’s name, namespace and IDs consistent. Repeated call IDs, missing names or call IDs, updates for another item, and non-string text fragments fail the response. A tool call without an item ID uses its call ID alone. Treat `toolcall_end` as progress and wait for a successful assistant result before executing any tool.

Responses replay preserves `completed` status on function and grammar tool calls. `prepareResponsesPrompt()` prepares request input, tool declarations and an optional initial effort baseline together. `convertResponsesMessages()` remains available for input-only replay.

The legacy ChatGPT adapter forwards a truthy `maxTokens` as `max_output_tokens`, with a minimum of 16. A model with `compat.supportsMaxOutputTokens: false` omits that field.

OpenAI Responses and legacy ChatGPT record reported reasoning removals in an `openai_input_transformations` diagnostic. Each entry retains its type, ID, action and reason. Routine `turn_boundary` removals are omitted because they repeat for earlier turns on every request. Missing, non-array and unrelated reports add no diagnostic. Removals are retained on incomplete responses too.

New requests reuse a cached ChatGPT connection for at most 45 minutes. At that age, the adapter closes it and sends the full context on a fresh connection. This leaves time before the server's one-hour connection limit for a long response to finish. It does not impose a response timeout or prevent the server from closing a response that runs past its connection limit.

Cancellation after acquiring a WebSocket and before sending the request closes the socket. A later request reconnects with a fresh socket.

Bedrock resolves the user-agent mode once during client setup.

Bedrock uses the AWS SDK's request handler. A custom `fetch` produces an error stream before a request is prepared or sent. Passing the current `globalThis.fetch` is accepted and keeps the SDK transport.

An explicit Bedrock `maxRetries` sets the number of additional SDK attempts for each command. Omitting the option keeps the SDK default. The SDK chooses the delay between attempts. A positive `timeoutMs` bounds the time until the command returns its stream, including SDK retries. The timer stops before the adapter reads the stream. `onResponse` receives each HTTP response, including unsuccessful attempts.

Bedrock checks `NO_PROXY` against the endpoint selected by the AWS SDK for the region, profile or inference profile ARN. A custom model endpoint uses its own URL for the check.

When Bedrock uses an HTTP proxy, its default credential provider uses the same proxy for SSO and token requests. Explicit static credentials keep their normal precedence. Selecting a proxy does not replace those keys with profile credentials.

Simple requests merge model sampling defaults, thinking-level defaults, and request sampling parameters in that order. They clamp the requested output allowance to the estimated remaining context. `getSupportedThinkingLevels()` reads model capabilities. `clampThinkingLevel()` selects a supported level.

The model collection resolves authentication before invoking a provider. Per-request headers override resolved headers without regard to case. `transformHeaders` receives the combined headers before dispatch. Its result replaces that map for this request, even if it omits provider or model defaults. To suppress a header that the transport generates, set its value to `null` where the adapter supports removal. Direct provider calls retain their usual defaults. Cancelling while the transform runs stops the wait and prevents dispatch.

An `onPayload` callback does not replace the authentication operation. In the built-in chat, image and classifier adapters, return an object to replace the request or `undefined` to keep it. The adapter checks the outer shape. The callback is responsible for provider-specific fields. Cancelling during the callback stops the wait and prevents dispatch. It cannot undo work performed by the callback itself.

## Prompt cache warming

The following functions calculate policy without starting timers or making requests.

- `getPromptCacheTtlMs(model, options)` converts the selected `model.promptCache` lifetime from seconds to milliseconds. An explicit `cacheRetention` takes precedence. Otherwise, `TOME_CACHE_RETENTION=long` selects long retention; other values select short retention. Request `env` values take precedence over the process environment when nonempty. `none` or an unknown lifetime returns `undefined`.
- `getCacheWarmingDelayMs(ttlMs)` returns `undefined` for a lifetime of at most 10 seconds. Otherwise it returns the earlier of 90% of the lifetime and 10 seconds before expiry, rounded down to milliseconds, with a minimum of 1 millisecond.
- `isCacheWarmingReplayable(model, options)` rejects Anthropic Messages requests with reasoning unless `compat.forceAdaptiveThinking` is true. Budget-based thinking can change the cached request when the output limit changes. Other requests are replayable.
- `supportsPromptCacheWarming(model, options)` also requires a non-deferred Anthropic Messages request and a retention tier with enough time for a refresh before the session limit. It does not estimate savings.
- `getCacheWarmingRequestOptions(options, signal)` returns a new options object with `maxTokens: 1`, `maxRetries: 0`, `disableContinuation: true` and the supplied cancellation signal. Other fields keep their values.
- `evaluateCacheWarming(model, promptTokens, phase)` returns costs, a continuation estimate, expected savings, whether economics are available and a `warm` or `stop` action. All costs use `calculateCost()`, including model pricing tiers.

A refresh costs one cache read plus one output token. The miss cost is the extra cost of a future cache miss over a cache hit, with a minimum of zero. It uses cache-write pricing when positive and input pricing otherwise. The continuation probability is 1 for `streaming` and 0.15 for `idle`. Expected savings equal continuation probability times miss cost, minus refresh cost. Savings of at least USD 0.05 select `warm`. Economics are available only with a positive prompt size and a positive cache-hit or cache-miss price.

Applications may schedule their own refreshes. The exported limits are `CACHE_WARMING_MAX_AGE_MS` (one hour), `CACHE_WARMING_MAX_IDLE_AGE_MS` (30 minutes), `CACHE_WARMING_MINIMUM_EXPECTED_SAVINGS` (USD 0.05), and `CACHE_WARMING_IDLE_CONTINUATION_PROBABILITY` (0.15). Manual callers enforce those limits and cancel pending requests when the conversation changes.

`PromptCacheWarmer` enforces the limits for a single replaceable session. It requires explicit enablement and an eligible non-deferred Anthropic Messages request with a cloneable transcript. Calling `cancel` or `start` while the snapshot is being captured invalidates the prior request, even if its replacement cannot be warmed. The provider callback receives an isolated snapshot with tools disabled and a one-token output limit. It must honor the abort signal. A refresh has at most 30 seconds and must finish before the cache or session expires. A failed refresh ends the session.

`requestedAt` records when the original request started in epoch milliseconds. It defaults to the time of `start()`. The warmer rejects future, nonfinite or expired timestamps. It measures each cache lifetime from the start of the request that refreshed the entry. Late timers check the expiry again before sending. `onUsage` can record late usage after cancellation. `onIdleUntil` requests an optional worker hold in epoch milliseconds and receives zero to release the hold. The hold starts when the session goes idle, even during a pending refresh. The host may cancel from inside the callback. Cancellation detaches the original signal and stops the active refresh without starting a second timer.

## Authentication and storage

`Credential` is either an `api_key` record or an `oauth` record. API-key records contain an optional key and provider environment values. OAuth records contain access and refresh tokens, an expiry timestamp, and provider fields.

A persistent `CredentialStore` implements `read`, `list`, `modify`, and `delete`. Serialize modifications for each provider. `modify` receives the current record and returns its replacement. Returning `undefined` retains the current record. Use `delete` to remove one. Respect operation cancellation before publishing changes.

`AuthContext` supplies asynchronous `env(name)` and `fileExists(path)` methods. The default context reads process environment values and checks local files. A browser or remote host can supply another context.

Qwen Token Plan resolves a nonempty plan key before the regional fallback:

| Provider                        | Plan key                                | Regional fallback            |
| ------------------------------- | --------------------------------------- | ---------------------------- |
| `qwen-token-plan`               | `QWEN_TOKEN_PLAN_TEAM_API_KEY`          | `QWEN_TOKEN_PLAN_API_KEY`    |
| `qwen-token-plan-cn`            | `QWEN_TOKEN_PLAN_TEAM_CN_API_KEY`       | `QWEN_TOKEN_PLAN_CN_API_KEY` |
| `qwen-token-plan-individual`    | `QWEN_TOKEN_PLAN_INDIVIDUAL_API_KEY`    | `QWEN_TOKEN_PLAN_API_KEY`    |
| `qwen-token-plan-individual-cn` | `QWEN_TOKEN_PLAN_INDIVIDUAL_CN_API_KEY` | `QWEN_TOKEN_PLAN_CN_API_KEY` |

The international gateway is `https://token-plan.maas.qwencloudapi.com/compatible-mode/v1`; China uses `https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1`. Team and Individual credentials remain isolated. Catalog generation removes deprecated entries and limits Individual catalogs to the documented model set.

`AuthInteraction` supplies `prompt` and `notify`, plus an optional cancellation signal. Prompts distinguish text, secrets, manual codes, and selections. Notifications distinguish information, authorization URLs, device codes, and progress. The host owns display and input. Device-code events can set `openBrowserOnConfirm` and `copyCodeOnConfirm`. Both default to true: a host can offer to open the browser or copy the code after confirmation. These are UI hints; the host may ignore them. Copying replaces the current clipboard contents.

A text prompt can set `optional: true` to accept an empty answer. An omitted flag means an answer is required. Secrets, manual codes and selections do not have this flag. GitHub Copilot uses an optional text prompt for its Enterprise domain; an empty answer selects github.com. An extension provider can use the same prompt contract through `models.login()`.

`models.login()` uses the registered provider's login method. An interaction can implement `prompt` and `notify` as class methods that use private fields. Expired OAuth credentials refresh through the credential store. Logout deletes the stored record. Login availability and model availability are separate checks. Cancelling while a sign-in waits for the credential store prevents a delayed write. Once the store admits the update, the registry calls the optional `interaction.onCredentialCommit()` callback and waits for the write to succeed or fail. The callback signals the start of the write, never successful persistence.

The OpenAI provider accepts ChatGPT subscription login when the application supplies a UUID through `LoginOptions.getDeviceId`. Registration saves the issued client ID and granted scopes. Renewal uses that client ID, and both exchanges require the direct token-use scope. Subscription credentials on the official OpenAI endpoint omit API-key-only output-limit, temperature and prompt-cache-retention fields. Classifier models require API-key authentication. The legacy ChatGPT provider has its own credentials and transport.

If login is cancelled while the loopback callback listener binds its TCP port, startup closes the listener and rejects the login.

Copilot login waits before its first device-code poll. Pending authorization keeps polling; a slow-down response increases the wait. Login exchanges the authorized token, reads the account's model catalog, and attempts to enable eligible model policies. Catalog and policy requests retry rate limits within a bounded time. Policy failures are best effort, but cancellation still rejects login. Invalid device-code, token, or catalog responses reject login before returning credentials.

A configuration check uses the API-key authentication method selected at its start. Replacing that method does not redirect a check that is already running.

Google requests retain the selected API key during client setup. Vertex's application-credential setup selects its project and location before reading request headers. Request headers resolve before client identity.

Anthropic API-key requests use `x-api-key`. OAuth and Copilot requests use bearer authentication. Request headers can replace or remove those headers. A gateway using only `cf-aig-authorization` must also set `Authorization: null` to suppress the SDK's ordinary authentication requirement. The adapter does not load the SDK's ambient credential profiles.

Anthropic workload identity requires `ANTHROPIC_FEDERATION_RULE_ID`, `ANTHROPIC_ORGANIZATION_ID`, and `ANTHROPIC_IDENTITY_TOKEN_FILE`. Optional `ANTHROPIC_WORKSPACE_ID` and `ANTHROPIC_SERVICE_ACCOUNT_ID` scope the token exchange. A resolved key or authentication header takes precedence. The SDK reads the identity file, exchanges its assertion, and caches the access token. Calls with the same endpoint, federation configuration and fetch implementation share that cache. Request-specific headers remain separate.

OAuth resolution refreshes tokens with at most five minutes remaining, or a larger requested `minOAuthValidityMs`. Concurrent requests check expiry again under the credential lock. Cancellation stops a caller waiting for that lock. After a refresh starts, it has a separate 15-second timeout and still saves the result if the caller cancels, because the previous refresh token may no longer work. When that deadline expires, the store releases its lock and ignores a late refresh result. An explicit `minOAuthValidityMs` also checks the refreshed token. The ordinary five-minute window only triggers refresh.

## Catalog refresh

`ModelsStore` implements `read`, `write`, and `delete` for provider catalog snapshots. `refresh({ allowNetwork: false })` restores stored overlays without a network fetch. Network refresh is enabled by default. `providers`, `force`, and `signal` narrow or cancel the operation. The result reports `aborted` and a map of provider errors.

A custom provider's `refreshModels()` receives the stored snapshot, resolved credential, network permission, cancellation signal, and `publish()` callback. Publish persistent and in-memory changes together. Superseded refreshes cannot publish into the current provider generation.

`personalizeOpenRouterCatalog(models, context)` in `@tome/ai/providers/openrouter` takes an abort signal, `allowNetwork`, an optional credential and an optional trusted API base URL. It checks cancellation first and reads no credential while offline. With a key and network access, it queries `/models/user` without following redirects. A successful result is a new list of matching installed chat models plus the original image and classifier models. An offline request, missing key or HTTP 401, 403 or 404 returns the original list by identity. Callers can distinguish an unconfirmed account from a confirmed empty result. Other failures propagate. The helper does not mutate, publish or persist a list.

The build-time catalog generator accepts token prices with an omitted unit or the unit `token`. Other units are ignored. An output-price override creates a context tier only when it supplies a price; input cache overrides can create a tier without replacing the token price.

## Provider composition

`getMetadata()` on a created provider exposes a frozen recommendation and the implemented API names by operation. A shared chat adapter can declare `chatApis` before its model list loads. An earlier snapshot stays frozen when a later refresh changes the recommendation. The hint never grants access to a model.

`createProvider()` accepts a provider identity, authentication methods, model definitions, and operation adapters. Supply a shared chat adapter or an API-keyed adapter map. Image and classifier adapters use separate maps. At least one operation adapter is required.

A `fetchModels` callback may return a list of models or `{ models, recommendedModel }`. A list uses the initial recommendation. The object can suggest any chat model in the combined list or return `null` to clear the hint. An unknown ID uses the initial suggestion. A refresh publishes the models and suggestion together after storage succeeds. Restoring a stored update also restores its suggestion. Keep separate model stores for different accounts. Read the current account’s available models before choosing one.

Overlay identity includes both model type and model ID, so chat and image operations can share an ID.

`getAvailable()` uses the provider's `filterModels` for the current credential. If the provider supplies only `filterAllModels`, it filters the full catalog first and returns its chat entries. `getAllAvailable()` and `getAvailableOfType()` use `filterAllModels` when present. Otherwise, they apply `filterModels` to chat entries and keep the other model types.

Catalog reads reuse the last published arrays. Restoring a stored overlay or publishing a fetched overlay rebuilds the full catalog and chat list once. An overlay replaces the first matching baseline entry; new identities keep their fetched order, and the last overlay with a repeated identity wins. A later publication creates new arrays without changing earlier snapshots.

`Model` includes its API, provider, endpoint, input modalities, limits, costs, reasoning capabilities, and optional compatibility metadata. `ImageModel` also declares output modalities. `ClassifierModel` declares its classifier API and context limit.

`ProviderCompat` from `@tome/ai/providers/compat-schema` types provider-wide and model-specific compatibility overrides. It is derived from `ProviderCompatSchema`, including the supported cache, reasoning and routing fields.

Chat Completions requests omit `tools` when no tools are declared. Set `compat.requiresToolsWithToolHistory` to true for a proxy that requires `tools: []` when replaying tool calls or results. It defaults to false.

## Images and classifiers

History normalization reads missing content first, then makes one image-support decision for the whole history. It converts unsupported images before running tool-ID callbacks. An encoder can read the current model capabilities again when it serializes the request.

`ImagesContext` contains text and image input. `AssistantImages` returns text and image output with `stop`, `error`, or `aborted` status. Images carry base64 data and MIME types. The model collection and built-in image adapters reject image references for text-only models before sending a request.

`ImagesOptions.aspectRatio` and `ImagesOptions.size` pass provider-specific strings to OpenRouter. The [request fields](images.md#openrouter-requests) depend on the image API. The selected provider validates the values.

Direct OpenRouter image requests capture the API key, fetch implementation and client identity before reading request headers. When you dispatch through `Models`, its transforms run before the adapter captures those options.

`ClassifierContext` contains JSON `state`, named `questions`, and optional images. Questions request a choice, a score, or a boolean probability. Answers retain those types. Classifier support and image input support depend on the selected model.

`ClassifierResult.responseId` retains a nonempty response identifier from System One or the tome classifier JSON protocol, including when answer parsing fails. System One preserves reported token usage and accepts complete OpenRouter billing for its total cost. Individual cost components remain catalog estimates. Other System One services keep their catalog-priced total. See [classification](classifiers.md) for billing and compatibility rules.

System One classifiers select their image encoding through `compat.imageInput`. `assets` sends referenced PNG or JPEG assets. `images` sends PNG, JPEG or WebP data URLs. `state-image-urls` places image URL parts before the state. The model sets the limit through `inputLimits.images.maxPerRequest`. The `images` encoding defaults to four images. Missing settings are detected from provider, endpoint and model ID. `compat.sendImageOptInHeader` controls the experimental TypeSafe image header. Requests without images do not add it. Text-only models reject image input before sending a request.

The catalog marks supported image input and the required encoding explicitly. This keeps the encoding stable when an endpoint is replaced with a proxy.

## Deferred work and session resources

A deferred chat result carries a provider handle. Persist that handle in the application. Use `fetchDeferred()` or `streamDeferred()` to retrieve it. Use `cancelDeferred()` when the supporting provider permits cancellation. Ordinary streaming and deferred retrieval use separate operations.

`cleanupSessionResources(sessionId?)` releases transport resources registered for a session. Omitting the session ID requests cleanup of all sessions. It calls each cleanup registered at the start of the pass once and reports combined failures. Changes to registrations take effect on the next pass. The application owns when sessions end.

Anthropic and Bedrock share session-level strict-tool fallback state. Later requests in a marked session send preferred tools without strict sampling. Required tools stay strict. Session cleanup clears the fallback. The record holds at most 10,000 session IDs and evicts the oldest insertion when full. Marking an existing ID preserves its insertion order. Requests without a session ID do not retain this state.

`Provider.refreshModelsAuth` controls authentication for the network catalog phase. `"credential"`, the default, resolves credentials and refreshes expired OAuth. `"configured"` checks whether authentication is configured, then calls the source with no credential and without refreshing OAuth. Local cache hydration still receives the stored credential. An offline refresh runs no network phase.

## Module entry points

`createHttpTranscriber()` from `@tome/ai/audio` accepts a multipart transcription endpoint. Cancelling a recording stops the response read and discards any late response. HTTP failures release unread bodies.

The package root exposes isolated model collections, public types, authentication contracts, transcript helpers, validation, event streams, diagnostics, and the scripted provider. `@tome/ai/models` exposes model operations. `@tome/ai/providers/*` exposes individual provider factories. `@tome/ai/api/*` exposes transport adapters.

`@tome/ai/oauth` exports types for OAuth integrations. Use `models.login()` to run a registered provider's login flow. `@tome/ai/bedrock-provider` exposes the Bedrock provider. `@tome/ai/compat` exposes the optional process-wide API registry. `@tome/ai/utils/*` exposes individual utilities. Prefer an isolated collection when separate consumers must not share registrations.

`@tome/ai/session-resources` exports session resource registration and cleanup without importing the complete model collection.

`@tome/ai/utils/sse` exports `SseDecoder` and `ServerSentEvent`. `push(bytes)` returns completed events; `end()` flushes pending UTF-8 and a final unterminated event. Data lines join with a newline. Raw lines remain available for diagnostics. LF, CRLF and lone CR line endings work across chunk boundaries.

`@tome/ai/utils/openrouter-finish-reason` reads native finish reasons, attaches diagnostics and flags empty failed stops. `applyOpenRouterNativeFinishReason()` preserves the normalized stop status. `flagOpenRouterEmptyStop()` applies the empty-output retry rule described above.

`getGoogleBudget()` from `@tome/ai/api/google/protocol` resolves token-based thinking budgets. Explicit custom budgets, including zero, take precedence. `xhigh` uses the high budget. Gemini 2.5 Pro, Flash and Flash-Lite use their documented defaults; an unknown model uses the dynamic budget `-1`.

## Request observation

The `telemetry` option accepts a `TelemetrySpan`. The model registry emits one logical request span around authentication and dispatch, or one poll span around a deferred fetch. Spans settle when the forwarded source result is observed.

`AI_TELEMETRY_SCHEMA` defines `tome.ai.request`, `tome.ai.poll`, first-chunk and block events, and request-duration, first-chunk-duration, token and cost metrics. Block events contain lengths and tool names without inspecting arguments. Histogram measurements carry the request span as an exemplar. Instruments are cached by metrics-adapter identity. Pending and deferred polls emit durations but no usage counters. Error diagnostics are capped at 500 characters; cancellation remains `ok`.

## Reported billing totals

Input for context estimates and pricing tiers includes uncached input, cache reads and cache writes. If a provider omits the total token count, the Bedrock, Google, Mistral and OpenAI Responses adapters derive it from input and output. Bedrock includes both cache counters. Google includes thought tokens in its output. If a derived token count exceeds the safe integer range, the request fails. Streaming chat adapters retain the last valid usage record.

When Bedrock, Google, Mistral or Chat Completions sends both input and output counts, they replace the previous snapshot. Omitted cache and reasoning details then default to zero. Sparse updates replace only the counters they report. Anthropic message deltas always update individual fields. Invalid counters never replace valid ones. An unchanged record keeps its reported total and price unless the provider supplies a new one.

`Usage.cost.totalFromProvider` is true when the response supplies complete valid billing data. Otherwise, the total uses catalog rates. OpenRouter BYOK responses include both the OpenRouter charge and the upstream inference charge. The input, output, cache-read, and cache-write fields remain catalog estimates, so their sum can differ from a provider-reported total. Calling `calculateCost()` resets `totalFromProvider` to false.

When you persist these records in the agent store, use nonnegative safe integers for all token counters and finite nonnegative numbers for all costs. See [the store contract](../../../docs/runtime-contract.md) for how invalid totals affect retries.

## Image output accounting

Optional `Usage.imageOutput` counts tokens already included in output. `ModelCost.imageOutput` prices that subset separately. Without a reported split, all output uses the image rate; without an image rate, ordinary output pricing applies. OpenRouter image models obtain this rate from `image_output`. Image responses preserve provider billing totals, and native image or decision usage can contain costs without token counts. See [image generation](images.md).

## SDK protocol compatibility

Connection errors retain details from at most five `Error` causes. Normalization reads each cause accessor once, so a changing getter cannot make it inspect a different value halfway through that level.

The Anthropic adapter pins `anthropic-version` to `2023-06-01` unless caller headers override it. Updating the SDK does not silently change the request protocol. Compatible endpoints can still receive `temperature` when enabled by model compatibility settings and not suppressed by thinking controls.

An Anthropic message-thread request retries once with the complete history after `thread_not_found`, `thread_already_continued`, `thread_continue_in_flight`, or `thread_fingerprint_mismatch`. An unsupported thread request retries without a thread and disables threads for that session after the retry succeeds. This also removes the thread flag from a concurrent request still preparing its payload. Other feature flags remain in place. Other errors and aborted calls are not reclassified as thread failures. Error codes are read from the SDK error body's readable `error.details.error_code` fields, including wrapped objects. These retries happen before streaming begins. A stream failure does not resend an already started response.

Google and Vertex use the supplied `fetch` or the current global fetch with its dispatcher settings. A positive `timeoutMs` bounds the wait for response headers on each HTTP attempt. The timer stops when the headers arrive. This applies to model requests from Vertex API-key and application-credential clients. Application-credential token requests still use the authentication library's HTTP client.

Google uses the SDK's default API version when the model has no base URL (`v1` with SDK 3.9.0). A supplied base URL already owns its API version and can select a beta endpoint. New provider finish reasons for malformed responses, missing thought signatures, escalation, disabled limited use and Model Armor produce `error` results. They retain partial output and the raw reason.

Both adapters disable automatic continuation. A `CONTINUATION` finish returns `length`, retains partial output and the raw stop reason, and sends no continuation request. The caller decides whether to request more output.

Google and Vertex preserve a nonempty thought signature across later chunks that omit it. Replay retains valid base64 signatures only for the same provider and model. Signed empty text and thinking parts stay in the request. A signature alone does not mark a streamed part as thinking; `thought: true` does.

Gemini 3 and later send tool-call IDs and nest tool-result images inside the function response. Older Gemini models send images in a separate user turn. Adjacent function responses share a user turn when no separate image turn intervenes. Tool arguments arrive in one complete delta per call. Missing or duplicate tool-call IDs receive distinct generated IDs.

An already cancelled request sends no model call. Cancellation after receiving content returns an `aborted` result with that content. `onProviderStreamEvent` runs before each chunk is normalized, and a failing observer ends the result as an error.

## Chat Completions reasoning replay

Thinking blocks retain the metadata needed to continue a provider's reasoning.
Older field-name signatures and structured `reasoning_details` remain readable.
Copilot's `reasoning_opaque` is stored with its reasoning field name in
`thinkingSignature`. A receipt without reasoning text has no field name. The
latest nonempty receipt replaces earlier receipts, and interrupted streams keep
the receipt received before the failure.

When sending history, structured details take priority over legacy encrypted
tool-call receipts. Those receipts take priority over an opaque receipt, which
otherwise accompanies the recorded reasoning text. Invalid or empty metadata is
ignored. Changing the destination model removes incompatible reasoning state.

## Bedrock family controls

For Bedrock families other than Claude and GPT, request encoding sends flat `reasoning_effort` only when the catalog or override explicitly maps that level. A supported off mapping is sent as well. Claude and GPT keep their family-specific request formats.

When `toolChoice` is `"none"` or the last active tool is removed, the Bedrock adapter omits `toolConfig`. Earlier calls and results become JSON text records labeled `pastToolCall` and `pastToolResult`, with supported images attached separately. Rewriting those exchanges invalidates reasoning signatures, so the adapter skips reasoning replay for that request. The stored transcript stays unchanged.

`BedrockCompat.supportsReasoningReplay` defaults to true. Setting it to false omits retained thinking blocks when building the next request, while preserving ordinary message content. The built-in Kimi metadata selects that behavior.

Ant Ling uses the DeepSeek-style thinking toggle. Its supported reasoning choices are off and high. The catalog generator reads its models from the public Bailing feed and omits deprecated entries.

## Module paths

Provider modules compose authentication, catalogs and request adapters. Modules under `api` implement request protocols. The Chat Completions implementations use `api/openai/chat-completions` and `api/mistral/chat-completions`, including their `.lazy` factories. Their catalog API identifiers remain `openai-completions` and `mistral-conversations`.

These descriptive package subpaths share their runtime module and declaration contracts with the previous paths. Prefix each path with `@tome/ai/`.

| Descriptive path                    | Previous path                    |
| ----------------------------------- | -------------------------------- |
| `api/cloudflare/endpoints`          | `api/cloudflare/client`          |
| `api/google/protocol`               | `api/google/shared`              |
| `api/mistral/chat-completions`      | `api/mistral/conversations`      |
| `api/mistral/chat-completions.lazy` | `api/mistral/conversations.lazy` |
| `api/openai/chat-completions`       | `api/openai/completions`         |
| `api/openai/chat-completions.lazy`  | `api/openai/completions.lazy`    |
| `api/openai/responses-codec`        | `api/openai/responses-shared`    |
| `api/shared/classifier-http`        | `api/shared/classifier-shared`   |
| `api/shared/system-one-protocol`    | `api/shared/system-one-shared`   |
| `providers/cloudflare-endpoints`    | `providers/cloudflare-stream`    |
| `providers/openrouter-catalog`      | `providers/openrouter-api`       |
| `utils/token-estimates`             | `utils/estimate`                 |
| `utils/client-identity`             | `utils/identity`                 |
| `utils/tool-validation`             | `utils/validation`               |

Workspace source resolution and compiled package resolution preserve these aliases. The internal OpenAI Chat Completions request, message and compatibility modules remain private under both names. Catalog JSON files, model IDs and provider IDs retain their existing names.
