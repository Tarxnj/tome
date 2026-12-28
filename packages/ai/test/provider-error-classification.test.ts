import { expect, test } from "vitest";
import { fauxAssistantMessage } from "../src/providers/faux.ts";
import { isRetryableAssistantError } from "../src/utils/retry.ts";
import { isContextOverflow } from "../src/utils/overflow.ts";
import { flagOpenRouterEmptyStop } from "../src/utils/openrouter-finish-reason.ts";

test("retry and overflow classification distinguishes transient provider failures from input limits", () => {
	for (const errorMessage of [
		"Throttling error: Too many tokens",
		"upstream_error: upstream SSE stream failed",
		"Provider stopped with: MALFORMED_RESPONSE",
	])
		expect(isRetryableAssistantError(fauxAssistantMessage([], { stopReason: "error", errorMessage }))).toBe(true);
	expect(
		isContextOverflow(
			fauxAssistantMessage([], { stopReason: "error", errorMessage: "Throttling error: Too many tokens" }),
		),
	).toBe(false);
	expect(
		isContextOverflow(
			fauxAssistantMessage([], {
				stopReason: "error",
				errorMessage: "400: Upstream request failed: decoded body exceeds 50331648 bytes",
			}),
		),
	).toBe(true);
});

test("only an empty malformed-response stop is promoted to a retryable OpenRouter failure", () => {
	for (const native of ["OTHER", "unknown", "insufficient_system_resource", "MALFORMED_RESPONSE"]) {
		const message = fauxAssistantMessage([], { stopReason: "stop" });
		flagOpenRouterEmptyStop(message, native);
		expect(message.stopReason).toBe(native === "MALFORMED_RESPONSE" ? "error" : "stop");
	}
});

test.each([
	["HTTP 503 temporarily unavailable", true],
	["Your request rate increased too quickly", true],
	["Request rate increased too quickly. To ensure system stability, wait before retrying.", true],
	["Request rate increased too quickly; billing quota exceeded", false],
	["stream disconnected before completion", true],
	["Connection closed.", true],
	["websocket_connection_limit_reached", true],
	["Responses websocket connection limit reached (60 minutes). Create a new connection.", true],
	["connection limit reached", false],
	['{"error":{"type":"api_error","message":"Connection closed."}}', true],
	["Connection closed by proxy server before the response completed", true],
	["Connection closed. Billing account unavailable", false],
	["Provider stopped with: error", true],
	["Provider finish_reason: content_filter", false],
	["Provider stopped with: unmapped_error", false],
	["The upstream stream was cut short after the reply had begun", true],
	["Request id a503b failed", false],
	["Input has 150000 bytes", false],
	["429 subscription_sharing_workplace_individual_usage_limit_exceeded", false],
	['HTTP 429: {"error":{"code":"1308","message":"Usage exhausted"}}', false],
	['HTTP 429: {"error":{"code": 1308}}', false],
	['HTTP 429: {"error":{"code":"13080"}}', true],
	['HTTP 429: {"message":"Request 1308 was throttled"}', true],
	["The queued request reached its admission ceiling", true],
	["HTTP 525: origin TLS handshake failed", true],
	["request id a525b was rejected", false],
	['{"error":{"type":"api_error","message":"Try again soon"}}', true],
	['{"error":{"type":"authentication_error","message":"Invalid key"}}', false],
	["Provider finish_reason: error", true],
	["Provider returned an empty response", true],
	["The model stopped before completing the response", true],
	["The provider is temporarily unavailable. Retry shortly.", true],
	["provider unavailable", false],
	["The provider ended the response before it was complete", true],
	["The connection to the provider was reset", true],
	["The provider reported a failure while generating the response", true],
	["Unable to process request. Repeat the request later.", true],
	["HTTP 525: billing disabled", false],
] as const)("classifies a provider failure without retrying permanent limits: %s", (errorMessage, expected) => {
	expect(isRetryableAssistantError(fauxAssistantMessage([], { stopReason: "error", errorMessage }))).toBe(expected);
});

test.each(["my_request_too_large", "request_too_large_but_retryable", "xrequest_too_large", "request_too_large9"])(
	"overflow ignores an error code inside %s",
	(code) => {
		expect(isContextOverflow(fauxAssistantMessage([], { stopReason: "error", errorMessage: `400: ${code}` }))).toBe(
			false,
		);
	},
);

test.each(["request_too_large", '"REQUEST_TOO_LARGE"', "[request_too_large]"])(
	"overflow accepts a complete code %s",
	(code) => {
		expect(isContextOverflow(fauxAssistantMessage([], { stopReason: "error", errorMessage: `400: ${code}` }))).toBe(
			true,
		);
	},
);
