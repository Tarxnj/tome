import { Type } from "typebox";
import { isRecord } from "../json.ts";
import { ListenerSet, notifyObserver } from "../state/observer.ts";
import { createCallClient, createCallHandler } from "../transport/calls.ts";
import { checked, memberSchema } from "./contract.ts";
import type { ObjectLink, ObjectNotice, ObjectRequest } from "./host.ts";
import { ObjectUnavailable } from "./service.ts";
import { copyObjectValue } from "./values.ts";

/** One ordered, authenticated, bidirectional channel. Abort signal on socket, process or worker loss. */
export interface ObjectChannel {
	readonly signal: AbortSignal;
	send(frame: object): unknown;
	subscribe(listener: (frame: unknown) => void): () => void;
}

const key = Type.String({ minLength: 1, maxLength: 128 });
const invoke = Type.Object({ op: Type.Literal("invoke"), key, method: key });
const request = Type.Union([
	Type.Object({
		op: Type.Literal("observe"),
		type: key,
		version: Type.Integer({ minimum: 1 }),
		key: Type.Unknown(),
		member: memberSchema,
	}),
	Type.Object({ op: Type.Literal("listen"), key }),
	Type.Object({ op: Type.Literal("open"), type: key, version: Type.Integer({ minimum: 1 }), key: Type.Unknown() }),
	Type.Object({
		op: Type.Literal("read"),
		key,
		after: Type.Optional(Type.String({ maxLength: 256 })),
		textEdits: Type.Optional(Type.Boolean()),
		compactEdits: Type.Optional(Type.Boolean()),
	}),
	Type.Object({ op: Type.Literal("change"), key, input: Type.Unknown() }),
	Type.Object({ op: Type.Literal("release"), key }),
]);

function sequence(seq: unknown) {
	if (typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 1) throw new ObjectUnavailable();
	return seq;
}

function endpoint(channel: ObjectChannel, dispose: () => void) {
	channel.signal.throwIfAborted();
	const lifetime = new AbortController();
	const { signal } = lifetime;
	let unsubscribe: (() => void) | undefined;
	function stop() {
		if (signal.aborted) return false;
		channel.signal.removeEventListener("abort", stop);
		lifetime.abort(new ObjectUnavailable());
		if (unsubscribe) notifyObserver(unsubscribe);
		dispose();
		return true;
	}
	function close() {
		if (stop() && !channel.signal.aborted) notifyObserver(() => channel.send({ kind: "closed" }));
	}
	function send(frame: object) {
		signal.throwIfAborted();
		notifyObserver(() => channel.send(frame), close);
	}
	function listen(receive: (message: Record<string, unknown>) => unknown) {
		channel.signal.addEventListener("abort", stop, { once: true });
		try {
			unsubscribe = channel.subscribe((frame) => {
				if (signal.aborted) return;
				if (!isRecord(frame)) return close();
				if (frame.kind === "closed") return stop();
				notifyObserver(() => receive(frame), close);
			});
			if (signal.aborted) unsubscribe();
			else if (channel.signal.aborted) stop();
		} catch (error) {
			close();
			throw error;
		}
	}
	return { signal, send, listen, close };
}

/** Bind the peer to an already authenticated connection. Do not send service errors across the boundary. */
export function serveObjects(link: ObjectLink, channel: ObjectChannel): () => void {
	link.signal.throwIfAborted();
	if (channel.signal.aborted) notifyObserver(() => link.close());
	let detach: (() => void) | undefined;
	// Until the first use, a grant may still be in transit when the reader cancels.
	const issued = new Map<string, number>();
	const peer = endpoint(channel, () => {
		issued.clear();
		if (detach) notifyObserver(detach);
		link.signal.removeEventListener("abort", peer.close);
		calls.close();
		notifyObserver(() => link.close());
	});
	const release = (key: string) => {
		issued.delete(key);
		notifyObserver(() => link.call({ op: "release", key }), peer.close);
	};
	const calls = createCallHandler<{ seq: number; request: unknown }>(async (call, signal) => {
		try {
			const request = readRequest(call.request);
			if (request.op !== "open" && request.op !== "observe") {
				issued.delete(request.key);
				return await link.call(request, signal);
			}
			const handle = checked(key, await link.call(request, signal));
			if (signal.aborted) release(handle);
			else issued.set(handle, call.seq);
			return handle;
		} catch {
			throw new ObjectUnavailable();
		}
	}, peer.send);
	link.signal.addEventListener("abort", peer.close, { once: true });
	try {
		detach = link.subscribe((notice) => {
			if (notice.kind === "revoked") issued.delete(notice.key);
			peer.send(notice);
		});
	} catch (error) {
		peer.close();
		throw error;
	}
	if (peer.signal.aborted) {
		notifyObserver(detach);
		return peer.close;
	}
	peer.listen((message) => {
		const seq = sequence(message.seq);
		if (message.kind === "abort") {
			for (const [handle, pending] of issued) if (pending === seq) release(handle);
			return calls.receive({ kind: "abort", seq });
		}
		if (message.kind === "call")
			return calls.receive({ kind: "call", seq, request: { seq, request: message.request } });
		throw new ObjectUnavailable();
	});
	return peer.close;
}

function readRequest(raw: unknown): ObjectRequest {
	if (isRecord(raw) && raw.op === "invoke") {
		const metadata = checked(invoke, {
			op: raw.op,
			key: raw.key,
			method: raw.method,
		});
		if (
			!Object.hasOwn(raw, "input") ||
			Object.keys(raw).some((name) => !["op", "key", "method", "input"].includes(name))
		)
			throw new ObjectUnavailable();
		return { ...metadata, input: copyObjectValue(raw.input) };
	}
	return checked(request, raw);
}

/** Pending calls fail on disconnect. Reopen views on a new authenticated channel without retrying writes. */
export function connectObjects(channel: ObjectChannel): ObjectLink {
	const listeners = new ListenerSet<[ObjectNotice]>();
	const peer = endpoint(channel, () => {
		calls.close();
		listeners.clear();
	});
	const calls = createCallClient<ObjectRequest>(peer.send);
	peer.listen((message) => {
		const { kind, key: handle } = message;
		if (kind === "changed" || kind === "revoked" || kind === "event") {
			const id = checked(key, handle);
			const notice: ObjectNotice =
				kind === "event"
					? { kind, key: id, value: checked(Type.Unknown(), message.value) }
					: kind === "changed" && message.paused !== undefined
						? { kind, key: id, paused: checked(Type.Boolean(), message.paused) }
						: { kind, key: id };
			for (const listener of listeners.snapshot()) notifyObserver(() => listener(notice));
			return;
		}
		const seq = sequence(message.seq);
		if (kind !== "result") throw new ObjectUnavailable();
		if (typeof message.error === "string") return calls.receive({ kind, seq, error: message.error });
		if (message.error !== undefined || !Object.hasOwn(message, "result")) throw new ObjectUnavailable();
		calls.receive({ kind, seq, result: message.result });
	});
	return {
		signal: peer.signal,
		close: peer.close,
		call: calls.call,
		subscribe: (listener) => (peer.signal.aborted ? () => {} : listeners.subscribe(listener)),
	};
}

/** Route one message kind from an existing IPC connection into a dedicated, ordered object channel. */
export function objectInbox(send: ObjectChannel["send"]) {
	const lifetime = new AbortController();
	let receiver: ((frame: unknown) => void) | undefined;
	return {
		signal: lifetime.signal,
		send,
		subscribe(listener: (frame: unknown) => void) {
			if (receiver) throw new Error("Object channel already bound.");
			receiver = listener;
			return () => {
				if (receiver === listener) receiver = undefined;
			};
		},
		receive(frame: unknown) {
			receiver?.(frame);
		},
		close() {
			lifetime.abort();
			receiver = undefined;
		},
	};
}
