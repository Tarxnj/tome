import { expect, it, vi } from "vitest";
import { HttpMcpTransport, McpClient } from "../src/index.ts";

const ping = { jsonrpc: "2.0", id: 1, method: "ping" } as const;
const url = "https://example.invalid/mcp";
const notification = { jsonrpc: "2.0", method: "notifications/initialized" } as const;

it.each(["\r", "\r\n", "\n"])("reads split event lines separated by %j without losing progress", async (eol) => {
	const progress = { jsonrpc: "2.0", method: "notifications/message", params: { data: "café" } };
	const done = { jsonrpc: "2.0", id: 1, result: {} };
	const data = ["id: start", `data: ${JSON.stringify(progress)}`, "", `data: ${JSON.stringify(done)}`, "", ""].join(
		eol,
	);
	const transport = new HttpMcpTransport({
		url,
		fetch: async () =>
			new Response(
				new ReadableStream({
					start(stream) {
						for (const byte of new TextEncoder().encode(data)) stream.enqueue(Uint8Array.of(byte));
						stream.close();
					},
				}),
				{ headers: { "content-type": "text/event-stream" } },
			),
	});
	const seen: unknown[] = [];
	transport.onmessage = (reply) => seen.push(reply);
	try {
		await transport.send(ping);
		expect(seen).toEqual([progress, done]);
	} finally {
		await transport.close();
	}
});

it("resumes a cut-off event from the last complete ID without posting the action again", async () => {
	const seen: string[] = [];
	const transport = new HttpMcpTransport({
		url,
		fetch: async (_url, init) => {
			const sent = init?.method === "POST";
			seen.push(sent ? "POST" : `GET ${new Headers(init?.headers).get("last-event-id")}`);
			return new Response(
				sent
					? 'id: stable\ndata:\n\nid: partial\ndata: {"jsonrpc":"2.0","id":'
					: 'data: {"jsonrpc":"2.0","id":1,"result":{"content":[]}}\n\n',
				{ headers: { "content-type": "text/event-stream" } },
			);
		},
	});
	const client = new McpClient({ transport, requestTimeoutMs: 3000 });
	try {
		await expect(client.callTool("save")).resolves.toEqual({ content: [] });
		expect(seen).toEqual(["POST", "GET stable"]);
	} finally {
		await client.close();
	}
});

it("stops rather than resuming a stale event ID after the server clears it", async () => {
	const methods: string[] = [];
	const transport = new HttpMcpTransport({
		url,
		fetch: async (_url, init) => {
			methods.push(init?.method ?? "GET");
			return init?.method === "POST"
				? new Response("id: old\ndata:\n\nid\ndata:\n\n", { headers: { "content-type": "text/event-stream" } })
				: new Response(null, { status: 405 });
		},
	});
	try {
		await expect(transport.send(ping)).rejects.toThrow(/interrupted/i);
		expect(methods).toEqual(["POST"]);
	} finally {
		await transport.close();
	}
});

it.each([202, 204, 200])(
	"rejects an HTTP %s request that finishes without a result but accepts an acknowledgement",
	async (status) => {
		const requests: string[] = [];
		const transport = new HttpMcpTransport({
			url,
			fetch: async (_url, init) => {
				requests.push(init?.method ?? "GET");
				return new Response(null, { status });
			},
		});
		try {
			await expect(transport.send(ping)).rejects.toThrow(/missing.*response/i);
			await transport.send(notification);
			expect(requests).toEqual(["POST", "POST"]);
		} finally {
			await transport.close();
		}
	},
);

it("cannot finish a concurrent tool call with another POST's result", async () => {
	const second = Promise.withResolvers<Response>();
	const pending = Promise.withResolvers<void>();
	const transport = new HttpMcpTransport({
		url,
		fetch: async (_url, init) => {
			const id = JSON.parse(String(init?.body)).id;
			if (id === 1) {
				await pending.promise;
				return Response.json([
					{ jsonrpc: "2.0", id: 2, result: { value: "first" } },
					{ jsonrpc: "2.0", id: 1, result: { value: "first" } },
				]);
			}
			pending.resolve();
			return second.promise;
		},
	});
	const client = new McpClient({ transport });
	try {
		const one = client.request("first");
		const two = client.request("second");
		await expect(one).resolves.toEqual({ value: "first" });
		second.resolve(Response.json({ jsonrpc: "2.0", id: 2, result: { value: "second" } }));
		await expect(two).resolves.toEqual({ value: "second" });
	} finally {
		await client.close();
	}
});

it("rejects an ended event stream when GET resume is not supported", async () => {
	const methods: string[] = [];
	const transport = new HttpMcpTransport({
		url,
		fetch: async (_url, init) => {
			methods.push(init?.method ?? "GET");
			return init?.method === "POST"
				? new Response("id: one\ndata:\n\n", { headers: { "content-type": "text/event-stream" } })
				: new Response(null, { status: 405 });
		},
	});
	try {
		await expect(transport.send(ping)).rejects.toThrow(/cannot resume/);
		expect(methods).toEqual(["POST", "GET"]);
	} finally {
		await transport.close();
	}
});

it("does not start a cancelled HTTP request or wait for a fetch that ignores cancellation", async () => {
	const reply = Promise.withResolvers<Response>();
	const calls: string[] = [];
	const transport = new HttpMcpTransport({
		url,
		timeoutMs: 0,
		fetch: async (_url, init) => {
			calls.push(init?.method ?? "GET");
			return reply.promise;
		},
	});
	const ctrl = new AbortController();
	const reason = new Error("No longer needed");
	const previous = transport.send(ping, { signal: ctrl.signal });
	ctrl.abort(reason);
	try {
		const outcome = await Promise.race([
			previous.then(() => "cancelled"),
			new Promise((resolve) => setImmediate(() => resolve("blocked"))),
		]);
		expect(outcome).toBe("cancelled");
		await expect(transport.send(ping, { signal: ctrl.signal })).rejects.toBe(reason);
		expect(calls).toEqual(["POST"]);
	} finally {
		reply.resolve(Response.json({ jsonrpc: "2.0", id: 1, result: {} }));
		await transport.close();
	}
});

it("ignores stray response bodies on acknowledgement so notifications cannot hold the channel open", async () => {
	let discarded = false;
	const transport = new HttpMcpTransport({
		url,
		fetch: async () =>
			new Response(
				new ReadableStream({
					cancel() {
						discarded = true;
					},
				}),
			),
	});
	const acknowledged = transport.send(notification);
	try {
		const state = await Promise.race([
			acknowledged.then(() => "done"),
			new Promise((resolve) => setImmediate(() => resolve("still reading"))),
		]);
		expect(state).toBe("done");
		expect(discarded).toBe(true);
	} finally {
		await transport.close();
		await acknowledged.catch(() => undefined);
	}
});

it("bounds reconnects even if each broken feed ends in an invalid envelope and a partial ID", async () => {
	vi.useFakeTimers();
	const lastIds: (string | null)[] = [];
	const transport = new HttpMcpTransport({
		url,
		fetch: async (_url, init) => {
			lastIds.push(new Headers(init?.headers).get("last-event-id"));
			return new Response("id: bogus\ndata: {}\n\nid: partial", {
				headers: { "content-type": "text/event-stream" },
			});
		},
	});
	const controller = new AbortController();
	try {
		const listening = transport.listen(controller.signal).catch((error: unknown) => error);
		await vi.advanceTimersByTimeAsync(7500);
		expect(lastIds).toEqual([null, null, null, null, null]);
		expect(await listening).toMatchObject({ message: expect.stringContaining("did not recover") });
	} finally {
		controller.abort();
		await transport.close();
		vi.useRealTimers();
	}
});

it("ignores responses on a standalone feed and propagates permanent failures", async () => {
	const received: unknown[] = [];
	const transport = new HttpMcpTransport({
		url,
		fetch: async () =>
			new Response('data: {"jsonrpc":"2.0","id":1,"result":true}\n\ndata: invalid\n\n', {
				headers: { "content-type": "text/event-stream" },
			}),
	});
	transport.onmessage = (message) => received.push(message);
	await expect(transport.listen(new AbortController().signal)).rejects.toThrow(SyntaxError);
	expect(received).toEqual([]);
	await transport.close();
	await expect(transport.send(ping)).rejects.toThrow("closed");
});

it.each(["subscriptions/listen", "tools/call"])("handles a lost %s stream without a resume ID", async (method) => {
	const transport = new HttpMcpTransport({
		url,
		fetch: async () =>
			new Response(
				new ReadableStream({
					start(controller) {
						controller.error(new TypeError("network offline"));
					},
				}),
				{ headers: { "content-type": "text/event-stream" } },
			),
	});
	await expect(transport.send({ ...ping, method })).rejects.toThrow(
		method === "subscriptions/listen" ? "subscription closed" : "network offline",
	);
	await transport.close();
});

it("resumes a transport read failure once over GET and never resends a POST", async () => {
	const calls: string[] = [];
	const transport = new HttpMcpTransport({
		url,
		fetch: async (_url, init) => {
			calls.push(init?.method ?? "");
			if (init?.method === "GET")
				return new Response('data: {"jsonrpc":"2.0","id":1,"result":7}\n\n', {
					headers: { "content-type": "text/event-stream" },
				});
			let started = false;
			return new Response(
				new ReadableStream({
					pull(controller) {
						if (started) controller.error(new TypeError("reset"));
						else controller.enqueue(new TextEncoder().encode("id: resume\n\n"));
						started = true;
					},
				}),
				{ headers: { "content-type": "text/event-stream" } },
			);
		},
	});
	const client = new McpClient({ transport });
	try {
		await expect(client.request("publish")).resolves.toBe(7);
		expect(calls).toEqual(["POST", "GET"]);
	} finally {
		await client.close();
	}
});

it("rejects empty subscriptions and discards a cancelled batch's trailing messages", async () => {
	const stop = new AbortController();
	const responses = [
		new Response(null, { status: 202 }),
		Response.json([{ jsonrpc: "2.0", id: 1, result: { protocolVersion: 12 } }, notification]),
	];
	const transport = new HttpMcpTransport({ url, fetch: async () => responses.shift() ?? Response.error() });
	await expect(transport.send({ ...ping, method: "subscriptions/listen" })).rejects.toThrow(
		"Missing MCP event stream",
	);
	const received: unknown[] = [];
	transport.onmessage = (reply) => {
		received.push(reply);
		stop.abort();
	};
	await transport.send({ ...ping, method: "initialize" }, { signal: stop.signal });
	expect(received).toEqual([{ jsonrpc: "2.0", id: 1, result: { protocolVersion: 12 } }]);
	await transport.close();
});

it("keeps a session when the caller cancels while reading an HTTP error", async () => {
	const started = Promise.withResolvers<void>();
	const stop = new AbortController();
	const transport = new HttpMcpTransport({
		url,
		timeoutMs: 0,
		fetch: async (_url, init) => {
			if (init?.method === "DELETE") return new Response(null, { status: 204 });
			if (!new Headers(init?.headers).has("mcp-session-id"))
				return new Response(null, { status: 202, headers: { "mcp-session-id": "session" } });
			return new Response(
				new ReadableStream(
					{
						pull() {
							started.resolve();
						},
					},
					{ highWaterMark: 0 },
				),
				{ status: 404 },
			);
		},
	});
	await transport.send(notification);
	const request = transport.send(ping, { signal: stop.signal });
	await started.promise;
	stop.abort();
	await request;
	await new Promise<void>((resolve) => setImmediate(resolve));
	expect(transport.sessionId).toBe("session");
	await transport.close();
});

it("backs off on temporary HTTP errors and respects an unsupported event feed", async () => {
	const statuses = [503, 405];
	const transport = new HttpMcpTransport({
		url,
		fetch: async () => new Response(null, { status: statuses.shift() ?? 500 }),
	});
	try {
		await transport.listen(new AbortController().signal);
		expect(statuses).toEqual([]);
	} finally {
		await transport.close();
	}
});
