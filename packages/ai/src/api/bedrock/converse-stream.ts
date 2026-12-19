import {
	BedrockRuntimeServiceException,
	ConverseStreamCommand,
	type ConverseStreamCommandInput,
} from "@aws-sdk/client-bedrock-runtime";
import type { SimpleStreamOptions, StreamFunction } from "../../types.ts";
import { collapseSystemMessages, getCurrentTools } from "../../utils/transcript.ts";
import { appendAssistantMessageDiagnostic } from "../../utils/diagnostics.ts";
import { prefersJsonSchemaStrictSampling } from "../shared/constrained-sampling.ts";
import {
	hasExceededStrictToolLimits,
	isStrictToolLimitErrorMessage,
	markStrictToolLimitsExceeded,
} from "../shared/strict-tool-limits.ts";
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
		const { client, observedResponse } = bedrockClient(model, options);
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
		let disablePreferredStrict = hasExceededStrictToolLimits(options.sessionId);
		try {
			for (;;) {
				const params = bedrockRequest(model, transcript, options, disablePreferredStrict);
				const preferred = params.toolConfig?.tools?.some(
					(tool) =>
						tool.toolSpec?.strict === true &&
						tool.toolSpec.name !== undefined &&
						preferredNames.has(tool.toolSpec.name),
				);
				const replacement = await options.onPayload?.(params, model);
				try {
					const response = await client.send(
						new ConverseStreamCommand(
							replacement === undefined ? params : (replacement as ConverseStreamCommandInput),
						),
						options.signal ? { abortSignal: options.signal } : {},
					);
					return { response, observed: observedResponse(), cleanup };
				} catch (error) {
					if (
						disablePreferredStrict ||
						!preferred ||
						options.signal?.aborted ||
						!(error instanceof BedrockRuntimeServiceException) ||
						error.name !== "ValidationException" ||
						!isStrictToolLimitErrorMessage(error.message)
					)
						throw error;
					disablePreferredStrict = true;
					markStrictToolLimitsExceeded(options.sessionId);
					appendAssistantMessageDiagnostic(output, {
						type: "bedrock_strict_tools_fallback",
						timestamp: Date.now(),
						error: { message: error.message },
						details: { reason: "strict_tool_limits_exceeded" },
					});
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
