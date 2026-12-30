import type { McpRequestOptions } from "./progress.ts";
import { cloneJson, isRecord } from "@tome/kit/json";
import { raceWithAbort } from "@tome/kit/platform";
import { McpError, type JsonRpcRequest, type JsonRpcResponse, type JsonRpcId } from "./mcp-messages.ts";

type InputMethod = "roots/list" | "sampling/createMessage" | "elicitation/create";
export type McpInputHandler = (
	params: Readonly<Record<string, unknown>>,
	signal: AbortSignal,
) => Record<string, unknown> | Promise<Record<string, unknown>>;

/** Supply only the server requests this connection may make. Handlers must authorize each response. */
export type McpInputHandlers = Partial<Readonly<Record<InputMethod, McpInputHandler>>> & {
	readonly custom?: Readonly<
		Record<
			string,
			| McpInputHandler
			| {
					readonly extension: string;
					readonly respond: McpInputHandler;
			  }
		>
	>;
};

interface InputSession {
	readonly handlers: McpInputHandlers;
	readonly clientExtensions: unknown;
	readonly serverExtensions: unknown;
}

function negotiated({ clientExtensions, serverExtensions }: InputSession, extension: string) {
	return (
		isRecord(clientExtensions) &&
		isRecord(serverExtensions) &&
		Object.hasOwn(clientExtensions, extension) &&
		Object.hasOwn(serverExtensions, extension)
	);
}

function resolveInput(method: string, session: InputSession) {
	const { handlers } = session;
	if (method === "roots/list" || method === "sampling/createMessage" || method === "elicitation/create")
		return handlers[method];
	const custom = handlers.custom;
	if (!custom || !Object.hasOwn(custom, method)) return;
	const handler = custom[method];
	if (typeof handler === "function") return handler;
	return handler && negotiated(session, handler.extension) ? handler.respond : undefined;
}

export type McpInteractionOptions = McpRequestOptions & {
	/** Handlers by result type, explicitly bound to a negotiated extension. Return the state for the next round. */
	readonly extensionResults?: Readonly<
		Record<
			string,
			{
				readonly extension: string;
				readonly respond: (
					result: Readonly<Record<string, unknown>>,
					signal: AbortSignal,
				) => string | Promise<string>;
			}
		>
	>;
};

export function inputCapabilities(handlers: McpInputHandlers) {
	return {
		...(handlers["roots/list"] && { roots: {} }),
		...(handlers["sampling/createMessage"] && { sampling: {} }),
		...(handlers["elicitation/create"] && { elicitation: { form: {} } }),
	};
}

function input(method: string, params: unknown, session: InputSession) {
	const handler = resolveInput(method, session);
	if (!handler) throw new McpError(`Unsupported MCP input request ${method}`, -32601);
	if (params !== undefined && !isRecord(params)) throw new McpError("Invalid MCP input parameters", -32602);
	return async (signal: AbortSignal) => {
		signal.throwIfAborted();
		const result = await handler(params ?? {}, signal);
		if (!isRecord(result)) throw new McpError("An MCP input handler must return an object");
		return cloneJson(result);
	};
}

interface Interaction extends InputSession {
	readonly signal: AbortSignal;
	readonly checkDeadline: () => void;
	readonly send: (fields: Record<string, unknown>) => Promise<unknown>;
	readonly extensions: McpInteractionOptions["extensionResults"];
}

async function answer(value: Record<string, unknown>, session: Interaction) {
	const { inputRequests, requestState } = value;
	if (
		(requestState !== undefined && typeof requestState !== "string") ||
		(inputRequests !== undefined && !isRecord(inputRequests))
	)
		throw new McpError("Invalid MCP input request");
	const questions = Object.entries(inputRequests ?? {}).map(([key, request]) => {
		if (!isRecord(request) || typeof request.method !== "string") throw new McpError("Invalid MCP input request");
		return { key, run: input(request.method, request.params, session) };
	});
	if (!questions.length && requestState === undefined) throw new McpError("Invalid MCP input request");
	const responses: [string, Record<string, unknown>][] = [];
	for (const question of questions) {
		session.checkDeadline();
		responses.push([question.key, await question.run(session.signal)]);
	}
	return {
		...(requestState !== undefined && { requestState }),
		...(inputRequests !== undefined && { inputResponses: Object.fromEntries(responses) }),
	};
}

const interactionLimit = 16;
export async function completeInteraction(options: Interaction): Promise<unknown> {
	const { signal, send, extensions } = options;
	let fields: Record<string, unknown> = {};
	for (let round = 1; ; round++) {
		const result = await send(fields);
		options.checkDeadline();
		if (!isRecord(result) || result.resultType === undefined || result.resultType === "complete") return result;
		if (round === interactionLimit) throw new McpError("Too many MCP interaction rounds");
		const type = result.resultType;
		if (type === "input_required") {
			fields = await raceWithAbort(answer(result, options), signal);
			continue;
		}
		const handler =
			typeof type === "string" && extensions && Object.hasOwn(extensions, type) ? extensions[type] : undefined;
		if (!handler || !negotiated(options, handler.extension)) throw new McpError("Unsupported MCP result type");
		const state = await raceWithAbort(Promise.resolve(handler.respond(result, signal)), signal);
		if (typeof state !== "string") throw new McpError("Invalid MCP extension state");
		fields = { requestState: state };
	}
}

/** Session requests use independent IDs. Cancellation must never complete a different client request. */
export class SessionInputs {
	readonly #waiting = new Map<JsonRpcId, AbortController>();
	cancel(id: unknown) {
		if (typeof id === "string" || typeof id === "number") this.#waiting.get(id)?.abort();
	}
	close() {
		for (const stop of this.#waiting.values()) stop.abort();
		this.#waiting.clear();
	}
	async reply(request: JsonRpcRequest, session: InputSession, send: (message: JsonRpcResponse) => Promise<void>) {
		const { id, method, params } = request;
		const base = { id, jsonrpc: "2.0" } as const;
		if (this.#waiting.has(id)) return;
		const stop = new AbortController();
		this.#waiting.set(id, stop);
		let reply: JsonRpcResponse;
		try {
			const run = input(method, params, session);
			reply = { ...base, result: await raceWithAbort(run(stop.signal), stop.signal) };
		} catch (error) {
			const missing = error instanceof McpError && error.code === -32601;
			reply = {
				...base,
				error: missing
					? { code: -32601, message: `Method not found: ${method}` }
					: { code: -32603, message: "MCP input handler failed" },
			};
		} finally {
			if (this.#waiting.get(id) === stop) this.#waiting.delete(id);
		}
		if (!stop.signal.aborted) await send(reply);
	}
}
