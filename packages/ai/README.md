# @tome/ai

Typed model requests, transcript handling and provider composition.

## Install and choose an entry

Use a tome workspace or the local release tarballs. This package declares Node.js `>=22.19.0 <26 || >=26.15.1`. Provider SDKs, TypeBox, and transport dependencies are regular dependencies; importing one provider limits loading but does not remove those npm dependencies. No optional npm dependency is required for the scripted provider below.

| Entry point                                                   | Use                                                                                                              |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `@tome/ai`                                                    | Model collection, shared types, faux provider, authentication stores, transcript helpers, and request utilities. |
| `@tome/ai/types`                                              | Shared content and model contracts without provider SDK declarations.                                            |
| `@tome/ai/models`                                             | Model collection and registry APIs.                                                                              |
| `@tome/ai/providers/all`                                      | Explicitly register the built-in providers with `builtinModels()`.                                               |
| `@tome/ai/providers/<name>`                                   | Register a selected provider.                                                                                    |
| `@tome/ai/api/<provider>/<api>`                               | Call a supported transport directly with explicit authentication.                                                |
| `@tome/ai/session-resources`                                  | Release cached transport resources for a session.                                                                |
| `@tome/ai/oauth`, `@tome/ai/lazy-oauth`                       | Node login flows and explicit lazy-chunk registration.                                                           |
| `@tome/ai/bedrock-provider`, `@tome/ai/lazy-bedrock-provider` | AWS provider implementation and lazy registration.                                                               |
| `@tome/ai/compat`                                             | Shared global registry for compatibility callers. Prefer an isolated collection for new applications.            |

The public manifest blocks internal helper modules even where a wildcard export exists. Use the [import-path reference](../../docs/api/ai/README.md) to select a supported adapter or utility path. Browser and Worker applications need an adapter and dependencies supported by that host. Keep Node OAuth, Bedrock loaders, and server callback code out of those bundles.

Shared model and content contracts are available from `@tome/ai/types` without loading provider SDK declarations. Existing `@tome/ai` type imports remain compatible.

The provider event `AuthEvent` comes from `@tome/ai`. Its `device_code` case uses the same `OAuthDeviceCodeInfo` fields as the callbacks in `@tome/ai/oauth`. The host receives the code and verification address. It can also honor the optional browser and clipboard choices. See the [device code contract](test/device-code.test-d.ts).

On a device sign-in, `slow_down` adds at least five seconds to the previous polling interval. A longer delay from the provider takes precedence. A canceled poll cannot finish sign-in. For failed token requests, report the status and recognized authorization codes. Provider response bodies, status text and error descriptions can contain credentials.

The model runtime and scripted provider work without credentials:

```ts
import { contentText, createModels, fauxAssistantMessage, fauxProvider } from "@tome/ai";

const scripted = fauxProvider();
scripted.setResponses([fauxAssistantMessage("Ready.")]);
const models = createModels();
models.setProvider(scripted.provider);

const response = await models.completeSimple(scripted.getModel(), {
	messages: [{ role: "user", content: "Hello", timestamp: Date.now() }],
});
console.log(contentText(response.content));
```

```text
Ready.
```

Set `maxRetries` to the number of additional transport attempts, using a nonnegative safe integer. `retryLimit(value)` checks this setting. Setting `maxRetries: 0` still allows a separate request for [strict-tool fallback](docs/tool-constraints.md#when-a-provider-rejects-a-strict-tool) or [thread recovery](docs/spec.md#sdk-protocol-compatibility). The shared retry helpers check for cancellation before calling the transport. Cancelling a request that has already started cannot undo work accepted by a provider.

Pass an `AbortSignal` to stop waiting for response headers, a body read or a pending response or stream callback. The callback can still finish in the background. Use `timeoutMs` to bound request setup on Google, Vertex, Bedrock and Mistral. The response can continue streaming after that deadline. See the [transport contracts](docs/spec.md) for retry and timeout scope.

Check `response.stopReason` before treating returned text as a completed answer. `error` and `aborted` can retain partial content; `toolUse` needs caller-owned tool execution; `deferred` needs a supporting provider's poll or fetch operation. The AI package returns calls and does not run agent tools by itself.

Providers own their authentication, catalogs and request implementations. `createModels()` resolves credentials and delegates requests. `createProvider()` combines chat, image and classifier implementations. Applications can inject credential and model stores.

Register individual providers to load only their catalogs, or use the explicit collection of built-in providers:

```ts
import { builtinModels } from "@tome/ai/providers/all";

const models = builtinModels();
const model = models.getModel("openai", "gpt-4o-mini");
console.log(model?.id);
```

```text
gpt-4o-mini
```

`getBuiltinProviders()` lists the packaged catalog. `builtinModels()` registers the default providers. Google AI Ultra appears in the catalog and requires explicit registration with `googleAiUltraProvider(client)` from `@tome/ai/providers/google-ai-ultra`.

Chat, image and classifier entries share provider authentication but use separate operations. Catalog lookups match registered provider and model IDs only. Reading a packaged catalog does not contact the provider. [Update the bundled data](docs/catalog.md) when adding models. For a custom provider with a refresh hook, `models.refresh()` can fetch new entries or restore its stored catalog offline.

The OpenAI, Azure, and legacy ChatGPT catalogs use these default context limits.
The OpenAI default limits requests to the standard price tier.

| Model         |  OpenAI |     Azure | Legacy ChatGPT |
| ------------- | ------: | --------: | -------------: |
| GPT-6.3 Astra | 272,000 | 1,050,000 |        272,000 |
| GPT-6.2 Astra | 272,000 | 1,050,000 |        272,000 |
| GPT-6.2 Sol   | 272,000 | 1,050,000 |        500,000 |

These models support reasoning through `max`. They do not offer an `off` level.
Requesting the `minimal` level sends the supported `low` effort. Catalog costs
include the higher token-price tier above 272,000 input and cached-input tokens.

Qwen Token Plan has separate Team and Individual providers for international and China accounts. Provider IDs stay unchanged. Each plan has its own key variable, with the older regional variable as a fallback. See [authentication](docs/spec.md#authentication-and-storage) for the variables.

A provider can set `refreshModelsAuth: "configured"` when its catalog source needs no request credential. The network refresh still requires configured authentication, but does not refresh OAuth or pass credentials to the catalog source. The default, `"credential"`, resolves a usable credential first.

Transcripts carry system messages and tool changes. The helpers replay the current prompt and tools, or retain updates in place for transports that support them. Event streams expose text, thinking and tool-call updates and return the completed assistant message.

Supported Responses models keep tool declarations in the input history, so removals and later loads preserve the existing request prefix. Addition-only transports fold changes through the last removal or redeclaration, then retain later additions in place. See [transcripts and tools](docs/spec.md#transcripts-and-tools) for the transport rules.

Mistral strict function schemas require the model to enable `compat.supportsStrictMode`. Preferred strict sampling otherwise uses ordinary schemas. Required strict sampling fails before transport when the capability is absent.

OpenAI Chat Completions and OpenAI/Azure Responses adapters use the OpenAI SDK. They support request and response callbacks, streaming tool arguments, grammar tools, retries and cache controls. Anthropic Messages uses the Anthropic SDK, with signed thinking replay, inline tool changes, strict-tool fallback and workload identity federation. To preserve the exact spelling of your registered tools when using an Anthropic OAuth credential, use `anthropicProvider({ claudeCodeToolNames: false })`. The default uses Claude Code tool names for those requests.

Direct Chat Completions adapters use `@tome/ai/api/openai/chat-completions` and `@tome/ai/api/mistral/chat-completions`. Their previous `openai/completions` and `mistral/conversations` subpaths remain aliases of the same modules. Model API identifiers and exported function names stay compatible. See [module paths](docs/spec.md#module-paths) for the other descriptive paths and retained aliases.

You can use an adapter directly:

```ts
import { normalizeContext, type Model } from "@tome/ai";
import { streamSimple } from "@tome/ai/api/openai/responses";

export function request(model: Model<"openai-responses">, apiKey: string) {
	const transcript = normalizeContext({
		messages: [{ role: "user", content: "Hello", timestamp: Date.now() }],
	});
	return streamSimple(model, transcript, { apiKey }).result();
}
```

For Bedrock, [disabling tools](docs/spec.md#bedrock-family-controls) keeps prior tool results available as history without advertising any tools on the next request.

For inline images in Anthropic Messages and Bedrock requests, use JPEG, PNG, GIF or WebP. Both adapters normalize `image/jpg` to `image/jpeg` and reject unsupported formats before sending. If a custom Anthropic effort mapping is invalid, the adapter uses low for minimal or low, medium for medium, and high otherwise.

Anthropic requests with a nonempty `sessionId` use server-side message threads by default on `api.anthropic.com`, including through provider aliases. For a gateway that supports threads, set `compat.supportsMessageThreads: true`. Setting it to `false` disables threads on any endpoint.

After a completed reply, a continuation sends only new messages when the history is unchanged. Changed prompts, tools or fixed request settings start a new thread. Recoverable thread rejections trigger one retry with the full history. Set `cacheRetention: "none"` to avoid threads, or `disableContinuation: true` for a replay such as cache warming. Call `cleanupSessionResources(sessionId)` when the session ends.

Login flows support OpenAI ChatGPT subscriptions, legacy ChatGPT, Anthropic, GitHub Copilot, OpenRouter, Kimi, Meta and xAI. ChatGPT sign-in authenticates direct OpenAI Responses requests; legacy ChatGPT uses a separate provider and supports SSE, WebSockets, account-scoped connection reuse, continuation requests, and session cleanup. Hosted partner authentication is excluded. The `tome-ai list` command lists login providers. `tome-ai login <provider>` stores credentials in `auth.json` in the current directory. See [authentication](docs/authentication.md) for prompts, storage, callbacks and provider renewal rules.

For a Node bundle that splits dynamic imports, call `registerLazyOAuthFlows()` from `@tome/ai/lazy-oauth` and `registerLazyBedrockProvider()` from `@tome/ai/lazy-bedrock-provider` in its startup code. Their literal imports keep the included login flows and AWS implementation inside lazy chunks. The modules load on first use. Without these hooks, the default loaders resolve from the installed package. Keep these Node helpers out of browser bundles.

Image generation supports text and image input and returns text and embedded images. Classifiers support System One, Cloudflare System One, OpenAI Decisions, llama.cpp token-probability classification and the tome classifier JSON protocol. Compose these adapters with `createProvider()` and custom model definitions.

System One and the tome classifier protocol retain reported response identifiers. OpenRouter System One uses its complete billed accounting for the total cost while retaining catalog estimates for individual cost components.

See [image generation](docs/images.md) for provider setup, request callbacks, outputs and usage. See [tool constraints](docs/tool-constraints.md) for strict schemas, grammar inputs and session-level fallback.

If an image or classification request fails, tome preserves its model, provider and error status even when the provider's error message cannot be read.

See [classification](docs/classifiers.md) for question formats, image inputs, probability reads and request failures.

GitHub Copilot exposes `microsoft-decision-1` at `/v1/systemone` and `gpt-6-luna-decisions` at `/v1/decisions` through classifier accessors. Both use the authenticated account endpoint. OAuth records chat and classifier availability separately; models absent from a recorded account list are omitted. Older credentials without a classifier list retain the complete classifier catalog.

Copilot chat models that declare effort controls forward the selected thinking level as `reasoning_effort`. Chat Completions usage reads reasoning tokens from nested completion details, then from the provider's top-level `reasoning_tokens` field. These tokens remain part of the reported output total.

The generic serialized message transport supports remote assistant events and diagnostic metadata. See [message transport](docs/message-transport.md) for framing, failure behavior and the Workers AI binding. The optional `@tome/ai/compat` entry provides a global API registry and catalog access. Prefer a `Models` collection when separate applications or requests need independent configuration.

Google and Vertex use the Google SDK, with thinking controls, signature replay, image tool results and custom fetch. Token-limit continuation responses return partial output with `stopReason: "length"`; the SDK does not send another request automatically. Vertex supports API keys and scoped application credentials. Bedrock uses the AWS SDK, with profile and bearer authentication, proxy routing, signed headers, encrypted reasoning and cache accounting. Mistral uses native HTTP and SSE, with thinking, tool arguments and prompt affinity. The Workers AI binding adapter forwards requests without changing their bodies or headers.

In Node, `getEnvApiKey("google-vertex", env)` from `@tome/ai/compat` checks the credential file on the first call. With a project and location set, `<authenticated>` means the file exists. The check does not validate its contents or contact Google. A path passed in `env.GOOGLE_APPLICATION_CREDENTIALS` is checked on every call. The process setting and default home location share one cached result until the path changes.

Maintainers can run `npm run generate:models --workspace @tome/ai` to fetch catalog sources and regenerate data and typed indexes. Bundled updates require every source to succeed. `--strict` applies the same rule to JSON-only exports. `--data-only` updates existing data without rewriting types. `--json-only --json-output <directory>` exports catalogs without modifying package source. The build validates catalog structure and content hashes.

Keep catalog updates compatible with the adapter versions that consume them. Removing an explicit compatibility setting can change requests from an older client even when the catalog still passes schema checks.

The generator lives in `catalog/generate.ts`. It reads models.dev v2, OpenRouter, NVIDIA and Vercel AI Gateway metadata. Protocol-specific endpoints determine routing where a provider lists several APIs. Provider corrections set verified limits, thinking controls and cache behavior. `scripts/hydrate-model-catalog.ts` imports an exported catalog; `catalog/check.ts` validates the generated files.

The repository can generate and verify a candidate weekly. `npm run review:models -- /tmp/tome-model-review` from the root produces an isolated report.

See [update the model catalog](docs/catalog.md) for generation commands, JSON exports, validation and changes to provider modules.

The [API contracts](docs/spec.md) describe collection methods, events, transcript changes, authentication, catalog publication, and session cleanup.

## Output headroom

Simple requests estimate the prompt before choosing a maximum output length. For models with a known context window, the baseline margin is one eighth of the window, rounded up and capped at 4,096 tokens. A long prompt can leave extra space for tokenizer differences. This is an estimate. The provider may count the same input differently. [Budget examples](test/request-budget.test.ts)

## Discover provider capabilities

Call `provider.getMetadata?.()` to read the recommended chat model and implemented chat, image and classifier APIs. A provider built with `createProvider` exposes this snapshot before any network refresh. A hand-written adapter can omit it. A [catalog refresh](docs/spec.md#provider-composition) can publish a new suggestion with the models it discovers. Read a fresh snapshot after a refresh and check account access before making a request.

## Prompt cache warming

The package exports cache-warming policy helpers. `getPromptCacheTtlMs()` reads the request's retention and the model's cache lifetime. `getCacheWarmingDelayMs()` chooses a refresh delay. `isCacheWarmingReplayable()` checks whether a one-token replay can preserve the cache. `evaluateCacheWarming()` estimates the refresh cost and expected saving in USD.

For managed timers, create a `PromptCacheWarmer` per active session. Supply `request` and set `enabled: true` only after the user opts in to additional provider charges. Call `start` with the request context and prompt token count. If you wait for the response before calling `start`, pass the original request's start time in epoch milliseconds as `requestedAt`. This keeps a slow response from extending the cache lifetime. On success, call `idle` with measured usage. Call `cancel` when replacing a prompt. Await `close` before releasing credentials so usage from requests already sent is recorded. A cancellation before dispatch prevents the pending request. The warmer saves no history or raw answers.

For custom scheduling, check lifetime, replay eligibility and projected savings before sending. Use `getCacheWarmingRequestOptions(options, signal)` to preserve request settings while limiting output to one token, disabling retries and avoiding changes to continuation checkpoints. Stop or replace a pending refresh when its conversation changes. See [cache-warming contracts](docs/spec.md#prompt-cache-warming) for the limits and calculations.

## Request telemetry

Pass a callback span as the request option `telemetry`. Keep the root adapter in your application. Model streams and deferred-response polls emit `tome.ai.request` and `tome.ai.poll` spans from authentication until the terminal result is observed. `AI_TELEMETRY_SCHEMA`, exported from the model module, describes the emitted fields.

Events record first-event delivery and completed block metadata: kind, index, UTF-16 character count and tool name. Attributes record provider, API, model, scalar reasoning level, stop reason, token usage, cost and response ID. Prompt text, generated text, thinking, tool arguments and deferred handles are not recorded. Error statuses use `provider_error` and at most 500 message characters; aborted requests remain successful telemetry operations.

Optional adapter metrics record request duration, time to first event, tokens and cost. Unfinished deferred polls do not increment token or cost counters. Request observation forwards the same stream events and result objects through one source iterator. Direct provider calls only forward the supplied span; automatic request instrumentation belongs to the model registry.

## Request identity

`createModels({ identity })` sets a default request identity. `withClientIdentity(models, identity)` adds a default to an existing collection. Each request can override individual fields. Set `attribution: null` to disable application attribution.

`userAgent` accepts `"short"`, `"detailed"`, or `{ custom: "my-app/1" }`. Detailed identity includes the package version, operating system, Node version and architecture. Attribution supplies a name, URL and optional categories for providers that support these headers. Explicit model and request headers take precedence, including through the compatibility entry point.

`ClientAttribution.url` remains a string. An empty string omits the optional OpenRouter `HTTP-Referer` header while retaining the client name and categories. `TOME_ATTRIBUTION` uses an empty URL because no repository URL is configured. Supply your application's URL to send a referrer.

[API reference](docs/api.md)

## Request lifetime and troubleshooting

Pass an `AbortSignal` to cancel a request. Custom fetch implementations should honor it while waiting for headers and reading the body. The [stream contracts](docs/spec.md#streams-and-results) describe how adapters release late responses. Check the remote result before repeating a request that can have side effects.

To check structured JSON without constructing a tool call, use [`createInputValidator`](docs/spec.md#read-structured-input-outside-a-tool-call). It resolves supplied schemas offline and checks JSON strictly. You can enable string format checks or convert a copy when reading form or model output.

Treat partial tool arguments as a preview. Check `argumentsError` before using a completed call and validate its arguments against the tool schema. For invalid tool arguments, use the path in the validation error to locate the field. Length and count errors report the bound, actual size and difference. String lengths count Unicode code points. Arrays count items and objects count properties. Retry delays stay within the configured ceiling, including at very large attempt numbers. A zero base delay stays zero.

Pass a request `signal` to cancel streaming or a deferred poll. Consume stream events and await `result()` for the terminal message. Reuse a `sessionId` only for the same logical session. When that session ends, call `cleanupSessionResources(sessionId)` to release registered continuation resources. This synchronous function can throw an `AggregateError` from cleanup callbacks. A `Models` collection has no global `close()` method.

A missing `getModel()` result usually means the provider is not registered or the model ID is absent. A catalog entry does not prove authentication or account access. Inspect `checkAuth()` without logging secret values, then use the shipped [authentication guide](docs/authentication.md) for that provider's configuration. Check the terminal `errorMessage` for request failures. Request options, retry policy, and model capabilities are defined in the shipped [API contracts](docs/spec.md), [tool constraints](docs/tool-constraints.md), [image guide](docs/images.md), and [classifier guide](docs/classifiers.md).

## Google AI Ultra

Applications with an approved Google desktop OAuth client can install the plan provider explicitly. Read client settings from the host configuration and store the resulting credential with the application's credential store.

```ts
import { googleAiUltraProvider } from "@tome/ai/providers/google-ai-ultra";

const provider = googleAiUltraProvider({ clientId, clientSecret });
models.setProvider(provider);
```

The provider uses the Interactions API with stateless transcript replay. It accepts text, images and tool results, streams function arguments, and carries signed reasoning across turns. Provider catalogs may supply optional `rank` and `label` metadata for discovery. Applications can display `auth.oauth.signedInLabel` after sign-in. [Google Interactions guide](https://ai.google.dev/gemini-api/docs/interactions) · [Native application OAuth](https://developers.google.com/identity/protocols/oauth2/native-app)
