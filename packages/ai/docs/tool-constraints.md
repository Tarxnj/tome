# Tool input constraints

Set a tool's `constrainedSampling` field to request provider-side input constraints. Omit it or set it to `false` for ordinary tool sampling. The selected model and transport determine which constraints they can enforce.

## JSON schemas

Use `{ type: "json_schema", strict: "prefer" }` to use strict sampling where supported. Unsupported schemas or transports fall back to ordinary sampling. Use `strict: "require"` when the request must fail before sending if strict sampling is unavailable.

Strict conversion clones the input schema. It never modifies the tool definition. The root must be an object schema. Every nested node needs a type, an enum or a supported `anyOf`. A bare constant or an empty schema does not meet that requirement.

Converted object schemas declare every property as required and set `additionalProperties: false`. An originally optional property accepts null unless it already does. Nested arrays and object properties are converted recursively.

References, definitions, intersections, exclusive unions, tuple items, structured object or array unions, conditional schemas and schema-valued additional properties are unsupported. Provider adapters may reject more keywords. A provider keyword validator's unexpected exception propagates; it is not treated as an unsupported-schema fallback.

## Grammars

Grammar tools use `{ type: "grammar", variants: { openai_lark: grammar } }` or an `openai_regex` variant. A nonempty Lark variant takes precedence when both are supplied. An unsupported transport uses the ordinary function-tool path. A grammar-capable transport rejects a declaration without a usable variant.

The parameter schema must be an object with exactly one required string property. That property's value is the grammar input. Native grammar calls are represented as custom tool calls on supporting OpenAI transports. History replay extracts the string argument and preserves the corresponding tool result.

The Chat Completions adapter holds early custom input until it knows the tool name and argument field. Streaming escapes only each new chunk when building the JSON argument text. The final input must continue the prefix already received. Closing again with the same final input is harmless. Appending after close, changing the final value after close or replacing an existing prefix fails.

## When a provider rejects a strict tool

Anthropic and Bedrock can retry once before streaming starts. The request must include a strict tool set to `prefer`. The provider must report a strict-tool capacity limit or identify an unsupported JSON Schema keyword in a preferred tool's input schema. The retry uses ordinary sampling for preferred tools. Tools set to `require` stay strict. If the provider names a required tool in a keyword error, the request fails.

An Anthropic stream can stop with `schema_enforcement_failed`. Check for `stopReason: "error"` before using any partial content. The adapter keeps the raw reason and usage and ends the stream. The caller's retry policy controls whether to request a fresh response.

Both adapters share a session record for these failures. When the request included a preferred strict tool, later requests with the same `sessionId` use ordinary sampling for preferred tools. This also applies to a caller's retry after a streamed schema failure.

GitHub Copilot enables strict tools for its Claude Messages models and its Responses models. Responses tools always include an explicit `strict` value. Ordinary tools send `false`, preserving optional arguments; supported strict sampling sends `true`. A model being listed does not establish account access or live provider acceptance.

The record keeps at most 10,000 session IDs. The oldest insertion is evicted when the limit is exceeded. Marking an existing session does not refresh its insertion order. Requests without a session ID create no record. `cleanupSessionResources(sessionId)` clears one session, and cleanup without a session ID clears all retained entries.

The application owns session lifetime and cleanup. Rate limits, authentication failures and general invalid tool inputs do not trigger this fallback.
