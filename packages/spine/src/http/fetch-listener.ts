import type { IncomingMessage, ServerResponse, RequestListener } from "node:http";
import { pipeline } from "node:stream/promises";
import { canSendError } from "./listener.ts";

const hop = new Set([
	"connection",
	"keep-alive",
	"proxy-authenticate",
	"proxy-authorization",
	"te",
	"trailer",
	"transfer-encoding",
	"upgrade",
]);

function incomingBody(req: IncomingMessage) {
	const chunks = req.iterator({ destroyOnReturn: false });
	return new ReadableStream<Uint8Array>(
		{
			async pull(controller) {
				const part: IteratorResult<Uint8Array> = await chunks.next();
				if (part.done) controller.close();
				else controller.enqueue(part.value);
			},
			async cancel() {
				await chunks.return?.();
				req.resume();
			},
		},
		{ highWaterMark: 0 },
	);
}

function toRequest(req: IncomingMessage, base: URL, signal: AbortSignal) {
	const path = req.url ?? "";
	if (req.headers.host?.toLowerCase() !== base.host || !path.startsWith("/") || /^\/[\\/]/.test(path)) return;
	const url = new URL(path, base);
	const headers = new Headers();
	for (const [key, value] of Object.entries(req.headers)) {
		if (value === undefined || hop.has(key)) continue;
		if (Array.isArray(value)) for (const field of value) headers.append(key, field);
		else headers.set(key, value);
	}
	const method = req.method ?? "GET";
	const init: RequestInit & { duplex: "half" } = { method, headers, signal, duplex: "half" };
	if (method !== "GET" && method !== "HEAD") init.body = incomingBody(req);
	return new Request(url, init);
}

async function reply(res: ServerResponse, response: Response) {
	for (const [key, value] of response.headers) if (!hop.has(key) && key !== "set-cookie") res.setHeader(key, value);
	const cookies = response.headers.getSetCookie();
	if (cookies.length) res.setHeader("set-cookie", cookies);
	res.writeHead(response.status);
	if (!response.body) res.end();
	else await pipeline(response.body, res);
}

/** Bridge a Fetch handler to a Node server. Pin the origin, including the port. */
export function fetchListener(origin: string, dispatch: (request: Request) => Promise<Response>): RequestListener {
	const base = new URL(origin);
	if (base.origin !== origin || !["http:", "https:"].includes(base.protocol))
		throw new TypeError("Invalid HTTP origin.");
	return (req, res) => {
		const stop = new AbortController();
		res.once("close", () => stop.abort());
		let request: Request | undefined;
		try {
			request = toRequest(req, base, stop.signal);
		} catch {
			request = undefined;
		}
		if (!request) {
			res.writeHead(400, { connection: "close" }).end();
			return;
		}
		const incoming = request;
		void Promise.resolve()
			.then(() => dispatch(incoming))
			.then((response) => reply(res, response))
			.catch(() => {
				if (canSendError(res)) res.writeHead(500, { connection: "close" }).end();
			})
			.finally(() => {
				if (incoming.body && !incoming.body.locked) void incoming.body.cancel().catch(() => undefined);
			});
	};
}
