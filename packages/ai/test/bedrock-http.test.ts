import { expectPresent } from "../../../test/expect-present.ts";
import { once } from "node:events";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { EventStreamCodec } from "@smithy/core/event-streams";
import { Type } from "typebox";
import { expect, test } from "vitest";
import { stream, streamSimple } from "../src/api/bedrock/converse-stream.ts";
import type { Model, ProviderResponse } from "../src/types.ts";
import { isRetryableAssistantError } from "../src/utils/retry.ts";
import { normalizeContext } from "../src/utils/transcript.ts";

function loopbackModel(server: Server): Model<"bedrock-converse-stream"> {
	return {
		api: "bedrock-converse-stream",
		provider: "bedrock",
		id: "sample-model",
		name: "Sample",
		reasoning: false,
		input: ["text"],
		contextWindow: 4096,
		maxTokens: 1024,
		baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	};
}
const env = {
	AWS_BEDROCK_SKIP_AUTH: "1",
	AWS_BEDROCK_FORCE_HTTP1: "1",
	AWS_REGION: "us-east-1",
	HTTP_PROXY: "",
	HTTPS_PROXY: "",
	ALL_PROXY: "",
};

test.each(["full", "simple", "callback failure", "pending event", "pending response", "pending body"] as const)(
	"Bedrock %s uses the native SDK transport and reports response headers once",
	async (mode) => {
		const codec = new EventStreamCodec(
			(bytes) => new TextDecoder().decode(bytes),
			(text) => new TextEncoder().encode(text),
		);
		const frames = Object.entries({
			messageStart: { role: "assistant" },
			contentBlockDelta: { contentBlockIndex: 0, delta: { text: "ready" } },
			contentBlockStop: { contentBlockIndex: 0 },
			messageStop: { stopReason: "end_turn" },
			metadata: { usage: { inputTokens: 2, outputTokens: 3, totalTokens: 5 } },
		}).map(([type, value]) =>
			codec.encode({
				headers: {
					":message-type": { type: "string", value: "event" },
					":event-type": { type: "string", value: type },
					":content-type": { type: "string", value: "application/json" },
				},
				body: new TextEncoder().encode(JSON.stringify(value)),
			}),
		);
		const requests: { path: string | undefined; headers: IncomingHttpHeaders; body: string }[] = [];
		const server = createServer((request, response) => {
			const chunks: Buffer[] = [];
			request.on("data", (chunk: Buffer) => chunks.push(chunk));
			request.on("end", () => {
				requests.push({ path: request.url, headers: request.headers, body: Buffer.concat(chunks).toString() });
				response.writeHead(200, {
					"content-type": "application/vnd.amazon.eventstream",
					"x-amzn-requestid": "offline-request",
					"x-custom-response": "received",
				});
				if (mode === "pending body") response.write(expectPresent(frames[0]));
				else response.end(Buffer.concat(frames));
			});
		});
		server.listen(0, "127.0.0.1");
		await once(server, "listening");
		const replies: ProviderResponse[] = [];
		const controller = new AbortController();
		const observer = Promise.withResolvers<void>();
		const stop = () => {
			controller.abort();
			return observer.promise;
		};
		try {
			const model = loopbackModel(server);
			const result = await (mode === "simple" ? streamSimple : stream)(
				model,
				normalizeContext({
					messages: [{ role: "user", content: "hello", timestamp: 0 }],
				}),
				{
					env,
					signal: controller.signal,
					onProviderStreamEvent() {
						if (mode === "pending body") controller.abort();
						return mode === "pending event" ? stop() : undefined;
					},
					headers: {
						authorization: "forbidden",
						host: "forbidden",
						"x-amz-date": "forbidden",
						"x-custom": "forwarded",
					},
					onResponse(info) {
						replies.push(info);
						if (mode === "callback failure") throw new Error("response callback failed with HTTP 503");
						return mode === "pending response" ? stop() : undefined;
					},
				},
			).result();
			expect(requests).toHaveLength(1);
			expect(requests[0]).toMatchObject({
				path: "/model/sample-model/converse-stream",
				headers: { "x-custom": "forwarded" },
			});
			expect(expectPresent(requests[0]).headers.authorization).not.toBe("forbidden");
			expect(expectPresent(requests[0]).headers.host).toContain("127.0.0.1:");
			expect(expectPresent(requests[0]).headers["x-amz-date"]).not.toBe("forbidden");
			expect(JSON.parse(expectPresent(requests[0]).body).messages).toEqual([
				{ role: "user", content: [{ text: "hello" }] },
			]);
			expect(replies).toHaveLength(1);
			expect(replies[0]).toMatchObject({
				status: 200,
				headers: { "x-amzn-requestid": "offline-request", "x-custom-response": "received" },
			});
			if (mode === "callback failure") {
				expect(result).toMatchObject({
					stopReason: "error",
					errorMessage: "response callback failed with HTTP 503",
				});
				expect(isRetryableAssistantError(result)).toBe(false);
			} else if (mode.startsWith("pending")) expect(result.stopReason).toBe("aborted");
			else
				expect(result).toMatchObject({
					stopReason: "stop",
					content: [{ type: "text", text: "ready" }],
					usage: { input: 2, output: 3, totalTokens: 5 },
				});
		} finally {
			observer.resolve();
			server.closeAllConnections();
			await new Promise<void>((resolve) => server.close(() => resolve()));
		}
	},
);

const context = normalizeContext({ messages: [{ role: "user", content: "hello", timestamp: 0 }] });
test.each([400, 403])(
	"Bedrock limits preferred keyword fallback to a validation rejection, status %d",
	async (status) => {
		const sent: unknown[] = [];
		const server = createServer(async (request, response) => {
			let body = "";
			for await (const chunk of request) body += chunk;
			sent.push(
				JSON.parse(body).toolConfig.tools.map(
					({ toolSpec }: { toolSpec: { strict?: boolean } }) => toolSpec.strict,
				),
			);
			response.writeHead(status, { "content-type": "application/json", "x-amzn-errortype": "ValidationException" });
			response.end(
				JSON.stringify({
					message:
						"tools.preview.input_schema: property 'x-unit' at '#/properties/size' is not supported, because it is not a JSON Schema keyword.",
				}),
			);
		});
		server.listen(0, "127.0.0.1");
		await once(server, "listening");
		try {
			const result = await stream(
				{ ...loopbackModel(server), compat: { supportsStrictMode: true } },
				normalizeContext({
					messages: context.messages,
					tools: [
						{
							name: "preview",
							description: "Preview",
							parameters: Type.Object({ size: Type.Number({ "x-unit": "pt" }) }),
							constrainedSampling: { type: "json_schema", strict: "prefer" },
						},
						{
							name: "publish",
							description: "Publish",
							parameters: Type.Object({}),
							constrainedSampling: { type: "json_schema", strict: "require" },
						},
					],
				}),
				{ env, maxRetries: 0 },
			).result();
			expect(result.stopReason).toBe("error");
			expect(sent).toEqual(
				status === 400
					? [
							[true, true],
							[undefined, true],
						]
					: [[true, true]],
			);
			expect(result.diagnostics?.[0]?.details?.reason).toBe(status === 400 ? "unsupported_tool_keyword" : undefined);
		} finally {
			server.closeAllConnections();
			await new Promise<void>((resolve) => server.close(() => resolve()));
		}
	},
);

test.each([-1, 0, 1])("Bedrock applies a retry limit of %d to the SDK request", async (maxRetries) => {
	let requests = 0;
	const replies: number[] = [];
	const server = createServer((request, response) => {
		request.resume();
		requests++;
		response.writeHead(503, {
			"content-type": "application/json",
			"x-amzn-errortype": "ServiceUnavailableException",
		});
		response.end('{"message":"Offline"}');
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	try {
		const result = await streamSimple(loopbackModel(server), context, {
			env,
			maxRetries,
			onResponse({ status }) {
				replies.push(status);
			},
		}).result();
		expect(result.stopReason).toBe("error");
		expect(requests).toBe(maxRetries + 1);
		expect(replies).toEqual(Array(requests).fill(503));
		if (maxRetries < 0) expect(result.errorMessage).toMatch(/maxRetries/);
	} finally {
		server.closeAllConnections();
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
});

test.each(["headers", "onResponse"])("Bedrock stops waiting for %s at the command deadline", async (phase) => {
	const replies: number[] = [];
	const server = createServer((request, response) => {
		request.resume();
		if (phase === "onResponse") {
			response.writeHead(200, { "content-type": "application/vnd.amazon.eventstream" });
			response.flushHeaders();
		}
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	try {
		const result = await stream(loopbackModel(server), context, {
			env,
			maxRetries: 0,
			timeoutMs: phase === "headers" ? 50 : 250,
			signal: AbortSignal.timeout(1500),
			onResponse({ status }) {
				replies.push(status);
				return new Promise<void>(() => {});
			},
		}).result();
		expect(result).toMatchObject({ stopReason: "error", errorMessage: expect.stringMatching(/timed out/i) });
		expect(replies).toEqual(phase === "headers" ? [] : [200]);
		expect(isRetryableAssistantError(structuredClone(result))).toBe(phase === "headers");
	} finally {
		server.closeAllConnections();
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
});
