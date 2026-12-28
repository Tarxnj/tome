import { once } from "node:events";
import { Agent, createServer, request, type IncomingMessage } from "node:http";
import { expect, it } from "vitest";
import { closeHttp, fetchListener, listenHttp } from "@tome/spine/http";
import { createFetchHandler } from "@tome/spine/http/fetch";

async function listener(dispatch: (incoming: Request) => Promise<Response>) {
	const incoming: IncomingMessage[] = [];
	const forwarded: Request[] = [];
	const agent = new Agent({ keepAlive: true, maxSockets: 1 });
	const server = createServer();
	const port = await listenHttp(server);
	const origin = `http://127.0.0.1:${port}`;
	const bridge = fetchListener(origin, async (req) => {
		forwarded.push(req);
		return dispatch(req);
	});
	server.on("request", (req, res) => {
		incoming.push(req);
		bridge(req, res);
	});
	function send(path: string, headers: Record<string, string> = {}, complete: boolean | "headers" = true) {
		const response = Promise.withResolvers<IncomingMessage>();
		const client = request(`${origin}${path}`, { agent, method: "POST", headers }, response.resolve);
		client.once("error", response.reject);
		client.setTimeout(3000, () => client.destroy(Error("Request timed out.")));
		if (complete === "headers") client.flushHeaders();
		else if (complete) client.end("unread payload");
		else client.write("first chunk");
		let text = "";
		const status = response.promise.then(async (res) => {
			res.setEncoding("utf8");
			res.on("data", (chunk: string) => {
				text += chunk;
			});
			await once(res, "end");
			return res.statusCode;
		});
		return { client, status, text: () => text };
	}
	return {
		incoming,
		forwarded,
		send,
		async close() {
			agent.destroy();
			await closeHttp([server]);
		},
	};
}

it.each([
	["authentication", "/", {}, 401],
	["origin", "/", { origin: "https://other.test" }, 403],
	["route", "/missing", { authorization: "yes" }, 404],
	["wrapper", "/wrapped", { authorization: "yes" }, 429],
] as const)(
	"releases an unread POST after an early %s response and reuses the connection",
	async (_phase, path, headers, expected) => {
		const handle = createFetchHandler({
			authenticate: (req) => (req.headers.get("authorization") === "yes" ? true : undefined),
			handle: () => false,
			wrap: ({ url }, next) => (url.pathname === "/wrapped" ? new Response(null, { status: 429 }) : next()),
		});
		const host = await listener(handle);
		try {
			expect(await host.send(path, headers).status).toBe(expected);
			expect(host.forwarded[0]?.bodyUsed).toBe(true);
			await expect.poll(() => host.incoming[0]?.listenerCount("readable")).toBe(0);
			expect(await host.send("/next").status).toBe(401);
			expect(host.incoming[1]?.socket).toBe(host.incoming[0]?.socket);
		} finally {
			await host.close();
		}
	},
);

it.each([false, "headers"] as const)(
	"drains an unfinished POST after responding before the upload completes (%s)",
	async (complete) => {
		const host = await listener(async () => new Response(null, { status: 401 }));
		try {
			const upload = host.send("/", {}, complete);
			expect(await upload.status).toBe(401);
			expect(host.forwarded[0]?.bodyUsed).toBe(true);
			const incoming = host.incoming[0];
			if (!incoming) throw Error("Missing incoming request.");
			await expect.poll(() => incoming.listenerCount("readable")).toBe(0);
			upload.client.end("last chunk");
			await expect.poll(() => incoming.readableEnded).toBe(true);
			expect(incoming.listenerCount("readable")).toBe(0);
			expect(await host.send("/next").status).toBe(401);
			expect(host.incoming[1]?.socket).toBe(incoming.socket);
		} finally {
			await host.close();
		}
	},
);

it.each(["consume", "stream"])("keeps request input available to a %s response until it finishes", async (mode) => {
	const host = await listener(
		async (incoming) => new Response(mode === "consume" ? await incoming.text() : incoming.body),
	);
	try {
		const upload = host.send("/");
		expect(await upload.status).toBe(200);
		expect(upload.text()).toBe("unread payload");
		expect(host.forwarded[0]?.bodyUsed).toBe(true);
		expect(host.incoming[0]?.readableEnded).toBe(true);
	} finally {
		await host.close();
	}
});

it("releases unread input after a failed dispatch", async () => {
	const host = await listener(async () => {
		throw Error("Dispatch failed.");
	});
	try {
		expect(await host.send("/").status).toBe(500);
		expect(host.forwarded[0]?.bodyUsed).toBe(true);
		await expect.poll(() => host.incoming[0]?.listenerCount("readable")).toBe(0);
	} finally {
		await host.close();
	}
});

it("releases a failed input reader when its upload disconnects", async () => {
	const reading = Promise.withResolvers<void>();
	const failed = Promise.withResolvers<unknown>();
	const host = await listener(async (incoming) => {
		const reader = incoming.body?.getReader();
		if (!reader) throw Error("Missing request body.");
		reading.resolve();
		try {
			await reader.read();
			throw Error("Upload unexpectedly completed.");
		} catch (error) {
			failed.resolve(error);
			throw error;
		} finally {
			reader.releaseLock();
		}
	});
	try {
		const upload = host.send("/", {}, "headers");
		await reading.promise;
		const ended = expect(upload.status).rejects.toThrow("Upload disconnected.");
		upload.client.destroy(Error("Upload disconnected."));
		await ended;
		expect(await failed.promise).toMatchObject({ code: "ECONNRESET" });
		await expect.poll(() => host.forwarded[0]?.body?.locked).toBe(false);
		expect(host.incoming[0]?.destroyed).toBe(true);
	} finally {
		await host.close();
	}
});
