import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { conversationId, createRuntime, entryId } from "@tome/agent";
import { createModels, fauxAssistantMessage, fauxProvider, fauxText } from "@tome/ai";
import { builtinModels } from "@tome/ai/providers/all";

const models = process.env.ANTHROPIC_API_KEY ? builtinModels() : createModels();
let modelRef: { provider: string; modelId: string };

if (process.env.ANTHROPIC_API_KEY) {
	modelRef = { provider: "anthropic", modelId: "claude-sonnet-4-6" };
} else {
	const scripted = fauxProvider();
	const reply = () => {
		scripted.appendResponses([reply]);
		return fauxAssistantMessage([fauxText("Streaming response from tome over SSE.")]);
	};
	scripted.setResponses([reply]);
	models.setProvider(scripted.provider);
	const model = scripted.getModel();
	modelRef = { provider: model.provider, modelId: model.id };
}

const runtime = createRuntime({ models });

const MAX_BODY_BYTES = 1_048_576;

class HttpError extends Error {
	readonly status: number;
	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

function parsePositiveId(raw: string | undefined, label: string): number {
	const parsed = Number(raw);
	if (!Number.isSafeInteger(parsed) || parsed < 1) {
		throw new HttpError(400, `${label} must be a positive safe integer`);
	}
	return parsed;
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
	const declaredLength = Number(req.headers["content-length"]);
	if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
		throw new HttpError(413, "Request body exceeds 1 MiB limit");
	}
	const chunks: Buffer[] = [];
	let totalBytes = 0;
	for await (const chunk of req) {
		const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
		totalBytes += buf.byteLength;
		if (totalBytes > MAX_BODY_BYTES) {
			throw new HttpError(413, "Request body exceeds 1 MiB limit");
		}
		chunks.push(buf);
	}
	const raw = Buffer.concat(chunks).toString("utf8");
	if (raw.length === 0) return {};
	try {
		const parsed = JSON.parse(raw) as unknown;
		if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
			throw new HttpError(400, "Request body must be a JSON object");
		}
		return parsed as Record<string, unknown>;
	} catch (error) {
		if (error instanceof HttpError) throw error;
		throw new HttpError(400, "Invalid JSON body");
	}
}

function writeJson(res: ServerResponse, status: number, body: unknown, extraHeaders?: Record<string, string>): void {
	res.writeHead(status, { "content-type": "application/json", ...extraHeaders });
	res.end(JSON.stringify(body));
}

async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
	const url = new URL(req.url ?? "/", "http://127.0.0.1");

	if (req.method === "POST" && url.pathname === "/conversations") {
		const conv = await runtime.createConversation({ agent: { model: modelRef } });
		writeJson(res, 201, { id: conv.id });
		return;
	}

	const msgMatch = /^\/conversations\/(\d+)\/messages$/.exec(url.pathname);
	if (req.method === "POST" && msgMatch) {
		const id = conversationId(parsePositiveId(msgMatch[1], "Conversation ID"));
		const conv = await runtime.openConversation(id);
		if (!conv) {
			writeJson(res, 404, { error: "Conversation not found" });
			return;
		}
		const body = await readJsonBody(req);
		if (typeof body.content !== "string" || !body.content.trim()) {
			throw new HttpError(400, "'content' must be a non-empty string");
		}
		const handle = await conv.submit({ type: "input", content: body.content });
		writeJson(res, 202, { submissionId: handle.id, runId: handle.runId });
		return;
	}

	const sseMatch = /^\/conversations\/(\d+)\/events$/.exec(url.pathname);
	if (req.method === "GET" && sseMatch) {
		const id = conversationId(parsePositiveId(sseMatch[1], "Conversation ID"));
		const conv = await runtime.openConversation(id);
		if (res.destroyed || res.writableEnded) return;
		if (!conv) {
			writeJson(res, 404, { error: "Conversation not found" });
			return;
		}
		res.writeHead(200, {
			"content-type": "text/event-stream",
			"cache-control": "no-cache",
			connection: "keep-alive",
		});
		res.write(": connected\n\n");
		const unsubscribe = conv.subscribe((event) => {
			if (res.destroyed || res.writableEnded) {
				unsubscribe();
				return;
			}
			res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
		});
		res.on("close", () => {
			unsubscribe();
		});
		return;
	}

	const snapMatch = /^\/conversations\/(\d+)\/snapshot$/.exec(url.pathname);
	if (req.method === "GET" && snapMatch) {
		const id = conversationId(parsePositiveId(snapMatch[1], "Conversation ID"));
		const conv = await runtime.openConversation(id);
		if (!conv) {
			writeJson(res, 404, { error: "Conversation not found" });
			return;
		}
		const afterParam = url.searchParams.get("after");
		const limitParam = url.searchParams.get("limit");
		let after: ReturnType<typeof entryId> | undefined;
		if (afterParam !== null) {
			after = entryId(parsePositiveId(afterParam, "Query parameter 'after'"));
		}
		let limit: number | undefined;
		if (limitParam !== null) {
			const parsed = Number(limitParam);
			if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 500) {
				throw new HttpError(400, "Query parameter 'limit' must be an integer between 1 and 500");
			}
			limit = parsed;
		}
		const snap = await conv.snapshot({
			...(after === undefined ? {} : { after }),
			...(limit === undefined ? {} : { limit }),
		});
		writeJson(res, 200, snap);
		return;
	}

	writeJson(res, 404, { error: "Not found" });
}

const server = createServer((req, res) => {
	void handleRequest(req, res).catch((error) => {
		if (res.headersSent) {
			console.error(error);
			res.end();
			return;
		}
		if (error instanceof HttpError) {
			if (error.status === 413) {
				writeJson(res, 413, { error: error.message }, { connection: "close" });
				res.on("finish", () => req.destroy());
				return;
			}
			writeJson(res, error.status, { error: error.message });
			return;
		}
		console.error(error);
		writeJson(res, 500, { error: "Internal server error" });
	});
});

const smokeMode = process.argv.includes("--smoke");
const port = smokeMode ? 0 : Number(process.env.PORT ?? 3000);

server.listen(port, "127.0.0.1", async () => {
	const address = server.address();
	if (!address || typeof address === "string") return;
	const baseUrl = `http://127.0.0.1:${address.port}`;
	console.log(`tome HTTP SSE server listening on ${baseUrl}`);

	if (!smokeMode) return;
	try {
		const createRes = await fetch(`${baseUrl}/conversations`, { method: "POST" });
		if (!createRes.ok) throw new Error(`POST /conversations failed with ${createRes.status}`);
		const created = (await createRes.json()) as { id: number };

		const sseAbort = new AbortController();
		const sseSignal = AbortSignal.any([sseAbort.signal, AbortSignal.timeout(10_000)]);
		const sseConnected = Promise.withResolvers<void>();
		let connected = false;
		const ssePromise = (async () => {
			try {
				const sseRes = await fetch(`${baseUrl}/conversations/${created.id}/events`, { signal: sseSignal });
				if (!sseRes.ok || !sseRes.body) throw new Error(`GET /events failed with ${sseRes.status}`);
				const reader = sseRes.body.getReader();
				const decoder = new TextDecoder();
				let collected = "";
				while (true) {
					const { value, done } = await reader.read();
					if (done) break;
					collected += decoder.decode(value, { stream: true });
					if (!connected && collected.includes(": connected")) {
						connected = true;
						sseConnected.resolve();
					}
					if (collected.includes("event: run_end")) {
						sseAbort.abort();
						break;
					}
				}
				if (!connected) sseConnected.reject(new Error("SSE stream closed before ': connected'"));
				return collected;
			} catch (error) {
				if (error instanceof Error && error.name === "AbortError" && sseAbort.signal.aborted) {
					return "event: run_end";
				}
				if (!connected) sseConnected.reject(error);
				throw error;
			}
		})();

		await sseConnected.promise;
		const msgRes = await fetch(`${baseUrl}/conversations/${created.id}/messages`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ content: "Say hello." }),
		});
		if (!msgRes.ok) throw new Error(`POST /messages failed with ${msgRes.status}`);
		const events = await ssePromise;
		const snapRes = await fetch(`${baseUrl}/conversations/${created.id}/snapshot`);
		if (!snapRes.ok) throw new Error(`GET /snapshot failed with ${snapRes.status}`);
		const snap = (await snapRes.json()) as { entries: unknown[] };
		console.log("SSE stream received run_end:", events.includes("event: run_end"));
		console.log("Snapshot entry count:", snap.entries.length);
	} finally {
		server.close();
		await runtime.close();
	}
});
