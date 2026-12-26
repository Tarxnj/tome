# Serialized message transport

The `tome-messages` API connects a model to a server that streams assistant events. It sends a JSON POST to `<baseUrl>/messages`. The request has `model`, `context` and `options` fields. It does not execute tools.

Import `stream` or `streamSimple` from `@tome/ai/api/tome/messages`. The model must use `api: "tome-messages"`. Supply an API key and a base URL for your server. The transport sends a bearer authorization header. Explicit request headers can replace or remove generated headers.

The serialized options are `temperature`, `maxTokens`, `reasoning`, `cacheRetention`, `sessionId` and `toolChoice`. Unset fields are omitted from JSON. An explicit retention setting takes precedence over `TOME_CACHE_RETENTION=long`; otherwise the server chooses its default. `debug: true` adds `debug=1` to the URL.

By default, the transport sends one request. Set `maxRetries` to allow additional attempts after transient HTTP failures such as 503. Each attempt uses the same serialized body.

`onPayload` can replace the request body. It cannot change the already selected API key. `onResponse` receives each response's status and headers before status validation. A failure in `onResponse` stops further attempts. `onProviderStreamEvent` observes each decoded event before conversion. Callback failures finish the stream with an error result.

## Events and completion

The response uses server-sent events. A frame can contain several `data:` lines; the decoder joins them with a newline before parsing JSON. It accepts LF, CRLF or lone CR framing, split UTF-8 characters, and a final frame without a blank-line terminator. Empty frames, JSON `null` and `[DONE]` are ignored. A `done` or `error` event is still required. The decoder scans incoming chunks once instead of rescanning a growing unfinished frame.

Text, thinking and tool-call events update one shared assistant message. Snapshot a partial value if you need to retain its state at that event. A block start can replace a text or thinking block or append the next block. Replacing a pending or completed tool call fails the stream. Later block events must address an existing block. Negative, fractional, sparse and nonnumeric indexes fail before array access.

Tool arguments appear as incremental JSON previews. A `toolcall_end` event replaces its preview with the final call. The decoder rejects a call before observation if any number in its arguments falls outside the finite JavaScript range. Late argument chunks do not alter a completed call. A second completion for the same call fails the stream. A `stop` or `toolUse` result with an unfinished tool call also fails, retaining the reported usage.

Terminal events supply usage and a stop reason. Optional response IDs, selected-model names, thinking levels and rewrite metadata are preserved. The result includes elapsed duration when the message began in this stream. A malformed response, missing body, failed callback or premature EOF returns a new error message; previously emitted partial events remain observable. Cancellation marks that failure as `aborted`.

Non-success HTTP responses include status and structured server error details in diagnostics. Unstructured response bodies are limited to 8,192 characters plus an ellipsis in diagnostics. The displayed error can still contain the full server message.

On a terminal event, parser failure, observer failure, or caller abort, the adapter cancels an unfinished response body and releases its reader lock. A pending read responds to the caller's abort signal. If `onResponse` fails before parsing starts, the adapter cancels the body without acquiring a reader. Cancellation failures during cleanup do not replace the request's result or original error.

The terminal result does not wait for every cleanup microtask. Treat `result()` as the settled model result rather than a response-body teardown barrier.

## Workers AI binding

`createAiBindingFetch()` from `@tome/ai/api/cloudflare/ai-binding` adapts a Workers AI binding for any API adapter that accepts `fetch`. It captures the binding's fetch method and owner together. A binding without that method fails during construction.

Use a model base URL that already names the binding route, such as `https://workers-binding.ai/ai-gateway/gateways/<gateway>/anthropic`. The adapter preserves the URL, request options, streaming body and response object. It does not translate API payloads or buffer the stream.

For gateway-stored credentials, set `cf-aig-authorization` to `Bearer ${CLOUDFLARE_GATEWAY_BINDING_AUTH_SENTINEL}` and remove placeholder provider headers with `Authorization: null` and `"x-api-key": null`. Import the sentinel from the binding module. The binding authenticates the in-account request; this adapter does not provision gateway credentials.
