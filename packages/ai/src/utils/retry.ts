import { responseObserverFailure, waitForObserver } from "../internal/stream-cleanup.ts";
import { formatThrownValue } from "./diagnostics.ts";
import { operationSignal } from "./abort.ts";
import { sleep } from "./sleep.ts";
import type { AssistantMessage } from "../types.ts";
const terminal =
	/GoUsageLimitError|FreeUsageLimitError|Monthly usage limit reached|monthly Google AI Ultra allowance|Google AI Ultra plan limit|available balance|insufficient_quota|out of budget|quota exceeded|billing|subscription_sharing_usage_limit_exceeded|subscription_sharing_workplace_individual_usage_limit_exceeded|"code"\s*:\s*"?1308(?![0-9])/i;
const transient = new RegExp(
	[
		"overloaded",
		"server_busy",
		"servers are currently busy",
		"currently experiencing high demand",
		"model is at capacity",
		"admission ceiling",
		"rate.?limit",
		"rate increased too quickly",
		"too many requests",
		"^throttling error:",
		"(?<![a-z0-9])(?:429|500|502|503|504|520|524|525)(?![a-z0-9])",
		"service.?(?:is.?)?(?:temporarily.?)?unavailable",
		"provider.?(?:is.?)?temporarily.?unavailable",
		"server.?error",
		"internal.?error",
		"provider.?returned.?(?:an.?)?error",
		'"type"\\s*:\\s*"api_error"',
		"exceeded request buffer limit while retrying upstream",
		"unable to forward upstream",
		"upstream.?request.?failed",
		"upstream_stream_read_error",
		"stream was interrupted",
		"stream disconnected before completion",
		"cut short after the reply had begun",
		"http/?2 stream failed",
		"upstream.?sse.?stream.?failed",
		"network.?error",
		"connection.?error",
		"connection.?refused",
		"connection.?lost",
		"connection.?closed",
		"other side closed",
		"fetch failed",
		"request to \\S+ failed, reason:",
		"getaddrinfo",
		"(?:^|[^a-z0-9_])(?:ECONN(?:RESET|ABORTED|REFUSED)|ETIMEDOUT|EPIPE)(?:$|[^a-z0-9_])",
		"connection reset by peer",
		"ENOTFOUND",
		"EAI_AGAIN",
		"upstream.?connect",
		"reset before headers",
		"socket hang up",
		"socket connection was closed",
		"timed? out",
		"timeout",
		"terminated",
		"websocket.?closed",
		"websocket.?error",
		"websocket.?connection.?limit.?reached",
		"ended without",
		"stream ended before message_stop",
		"stream ended before a terminal response event",
		"http2 request did not get a response",
		"provider finish_reason: error",
		"provider stopped with: error",
		"provider stopped with: malformed_response",
		"returned an empty response",
		"stopped before completing the response",
		"ended the response before it was complete",
		"connection to the provider was reset",
		"reported a failure while generating the response",
		"pending stream has been canceled",
		"retry delay",
		"you can retry your request",
		"try your request again",
		"please retry your request",
		"repeat the request later",
		"ResourceExhausted",
		"subscription_sharing_usage_unavailable",
		"subscription_sharing_user_unavailable",
	].join("|"),
	"i",
);
export interface RetryPolicy {
	enabled: boolean;
	maxRetries: number;
	baseDelayMs: number;
	maxAgentDelayMs?: number;
}
export const DEFAULT_MAX_AGENT_RETRY_DELAY_MS = 60_000;
/** Validate the number of additional attempts before starting a request. Zero allows only the initial call. */
export function retryLimit(maxRetries: number): number {
	if (!Number.isSafeInteger(maxRetries) || maxRetries < 0)
		throw new RangeError("maxRetries must be a nonnegative safe integer");
	return maxRetries;
}
export function retryDelayMs(policy: Pick<RetryPolicy, "baseDelayMs" | "maxAgentDelayMs">, attempt: number): number {
	const limit = policy.maxAgentDelayMs ?? DEFAULT_MAX_AGENT_RETRY_DELAY_MS;
	const maxDelay = Number.isFinite(limit) ? Math.max(0, limit) : DEFAULT_MAX_AGENT_RETRY_DELAY_MS;
	if (policy.baseDelayMs <= 0 || maxDelay === 0) return 0;
	const exponent = Math.max(0, attempt - 1);
	if (exponent >= Math.log2(maxDelay) - Math.log2(policy.baseDelayMs)) return maxDelay;
	// A tiny fractional base can still produce a finite delay when 2 ** exponent overflows.
	const computed =
		exponent > 1023 ? 2 ** (Math.log2(policy.baseDelayMs) + exponent) : policy.baseDelayMs * 2 ** exponent;
	return Number.isFinite(computed) ? Math.min(computed, maxDelay) : maxDelay;
}
export interface RetryCallbacks {
	onRetryScheduled?: (
		attempt: number,
		maxAttempts: number,
		delayMs: number,
		errorMessage: string,
	) => void | Promise<void>;
	onRetryAttemptStart?: () => void | Promise<void>;
	onRetryFinished?: (success: boolean, attempt: number, finalError?: string) => void | Promise<void>;
}
function retryableMessage(message: AssistantMessage): string | undefined {
	const { errorMessage } = message;
	if (
		message.stopReason === "error" &&
		errorMessage &&
		!message.diagnostics?.some((item) => item.type === responseObserverFailure) &&
		!terminal.test(errorMessage) &&
		((message.api === "anthropic-messages" && message.rawStopReason === "schema_enforcement_failed") ||
			transient.test(errorMessage))
	)
		return errorMessage;
	return undefined;
}
export function isRetryableAssistantError(message: AssistantMessage): boolean {
	return retryableMessage(message) !== undefined;
}
export async function retryAssistantCall(
	produce: () => Promise<AssistantMessage>,
	policy: RetryPolicy | undefined,
	signal: AbortSignal | undefined,
	callbacks?: RetryCallbacks,
): Promise<AssistantMessage> {
	signal?.throwIfAborted();
	const maximum = policy?.enabled ? retryLimit(policy.maxRetries) : 0;
	let attempt = 0;
	for (;;) {
		let response: AssistantMessage;
		try {
			response = await produce();
		} catch (error) {
			if (attempt) await callbacks?.onRetryFinished?.(false, attempt, formatThrownValue(error));
			throw error;
		}
		if (response.stopReason === "aborted") {
			if (attempt) await callbacks?.onRetryFinished?.(false, attempt);
			return response;
		}
		if (response.stopReason !== "error") {
			if (attempt) await callbacks?.onRetryFinished?.(true, attempt);
			return response;
		}
		const errorMessage = retryableMessage(response);
		if (!policy || attempt >= maximum || errorMessage === undefined) {
			if (attempt) await callbacks?.onRetryFinished?.(false, attempt, response.errorMessage);
			return response;
		}
		attempt++;
		const delay = retryDelayMs(policy, attempt);
		let inBackoff = false;
		try {
			await waitForObserver(callbacks?.onRetryScheduled?.(attempt, maximum, delay, errorMessage), signal);
			inBackoff = true;
			await sleep(delay, operationSignal(signal));
			inBackoff = false;
			signal?.throwIfAborted();
			await waitForObserver(callbacks?.onRetryAttemptStart?.(), signal);
			signal?.throwIfAborted();
		} catch (error) {
			if (signal?.aborted) {
				await callbacks?.onRetryFinished?.(false, attempt, errorMessage);
				const { errorMessage: _error, ...rest } = response;
				return { ...rest, stopReason: "aborted" };
			}
			const cause = inBackoff ? errorMessage : formatThrownValue(error);
			await callbacks?.onRetryFinished?.(false, attempt, cause);
			throw error;
		}
	}
}
