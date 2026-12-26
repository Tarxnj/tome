import { responseDeadline } from "../../internal/stream-cleanup.ts";
import { raceWithAbortSignal } from "../../utils/abort.ts";
import { requestPayload } from "../../internal/request-payload.ts";
import { strictToolFallback } from "../../internal/strict-tool-fallback.ts";
import { BedrockRuntimeServiceException, ConverseStreamCommand } from "@aws-sdk/client-bedrock-runtime";
import type { SimpleStreamOptions, StreamFunction } from "../../types.ts";
import { collapseSystemMessages, getCurrentTools } from "../../utils/transcript.ts";
import { appendAssistantMessageDiagnostic } from "../../utils/diagnostics.ts";
import { prefersJsonSchemaStrictSampling } from "../shared/constrained-sampling.ts";
import { hasExceededStrictToolLimits, markStrictToolLimitsExceeded } from "../shared/strict-tool-limits.ts";
import { bedrockClient } from "./client.ts";
import { bedrockRequest, bedrockSimpleOptions } from "./request.ts";
import { bedrockStream } from "./stream.ts";
import type { BedrockOptions } from "../shared/options.ts";
export type { BedrockOptions, BedrockThinkingDisplay } from "../shared/options.ts";
export const stream: StreamFunction<"bedrock-converse-stream", BedrockOptions> = (model, context, options = {}) => {
	const transcript = collapseSystemMessages(context);
	return bedrockStream(model, options, async (output) => {
		// The AWS SDK owns this transport and cannot use a fetch override.
		if (options.fetch && options.fetch !== globalThis.fetch)
			throw new Error("Custom fetch is not supported by the Amazon Bedrock adapter");
		options.signal?.throwIfAborted();
		const { client, prepare, send, observedResponse } = bedrockClient(model, options);
		const cleanup = () => {
			try {
				client.destroy();
			} catch {
				// The response has settled. A failing SDK destructor cannot change its outcome.
			}
		};
		const preferredNames = new Set(
			getCurrentTools(transcript.messages)
				.filter(prefersJsonSchemaStrictSampling)
				.map((tool) => tool.name),
		);
		let pendingRoute = prepare;
		let disablePreferredStrict = hasExceededStrictToolLimits(options.sessionId);
		try {
			for (;;) {
				const params = bedrockRequest(model, transcript, options, disablePreferredStrict);
				const payload = await requestPayload(options, model, params);
				const { signal, clear } = responseDeadline("Bedrock", options.timeoutMs, options.signal);
				try {
					if (pendingRoute) {
						await raceWithAbortSignal(pendingRoute(client, signal), signal);
						pendingRoute = undefined;
					}
					const response = await send(new ConverseStreamCommand(payload), signal);
					return { response, observed: observedResponse(), cleanup };
				} catch (error) {
					if (
						disablePreferredStrict ||
						options.signal?.aborted ||
						!(error instanceof BedrockRuntimeServiceException) ||
						error.name !== "ValidationException" ||
						(error.$metadata.httpStatusCode !== undefined && error.$metadata.httpStatusCode !== 400)
					)
						throw error;
					const preferred = new Set<string>();
					for (const { toolSpec } of payload.toolConfig?.tools ?? [])
						if (toolSpec?.strict === true && toolSpec.name && preferredNames.has(toolSpec.name))
							preferred.add(toolSpec.name);
					const reason = strictToolFallback(error.message, preferred);
					if (!reason) throw error;
					disablePreferredStrict = true;
					markStrictToolLimitsExceeded(options.sessionId);
					appendAssistantMessageDiagnostic(output, {
						type: "bedrock_strict_tools_fallback",
						timestamp: Date.now(),
						error: { message: error.message },
						details: { reason },
					});
				} finally {
					clear();
				}
			}
		} catch (error) {
			cleanup();
			throw error;
		}
	});
};
export const streamSimple: StreamFunction<"bedrock-converse-stream", SimpleStreamOptions> = (
	model,
	context,
	options = {},
) => stream(model, context, bedrockSimpleOptions(model, context, options));
