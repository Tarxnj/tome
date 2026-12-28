import { MessageChannel } from "node:worker_threads";
import { createCallClient, createCallHandler, type CallRequest } from "@tome/spine/calls";
import { expect, it, vi } from "vitest";

it("routes out-of-order replies and stops a caller even if the remote operation never settles", async () => {
	const { port1, port2 } = new MessageChannel();
	const started = Promise.withResolvers<AbortSignal>();
	const slow = Promise.withResolvers<string>();
	const client = createCallClient<string>((message) => port1.postMessage(message));
	const handler = createCallHandler<string>(
		async (request, signal) => {
			if (request === "slow") {
				started.resolve(signal);
				return slow.promise;
			}
			if (request === "error") throw Error("declined");
			return request.toUpperCase();
		},
		(reply) => port2.postMessage(reply),
	);
	port1.on("message", client.receive);
	port2.on("message", handler.receive);
	try {
		const abort = new AbortController();
		const old = client.call("slow", abort.signal);
		const signal = await started.promise;
		expect(await client.call("now")).toBe("NOW");
		abort.abort(new Error("stop"));
		await expect(old).rejects.toThrow("stop");
		await vi.waitFor(() => expect(signal.aborted).toBe(true));
		slow.resolve("stale");
		await expect(client.call("error")).rejects.toThrow("declined");
		await expect(client.call("fresh")).resolves.toBe("FRESH");
	} finally {
		client.close();
		handler.close();
		port1.close();
		port2.close();
	}
});
it("contains transport failures, refuses stale requests and releases all active work on disconnect", async () => {
	const frames: CallRequest<string>[] = [];
	const client = createCallClient<string>((message) => {
		if (message.kind === "abort" || message.request === "fail") throw Error("offline");
		frames.push(message);
	});
	await expect(client.call("never", AbortSignal.abort(Error("stop")))).rejects.toThrow("stop");
	expect(frames).toEqual([]);
	await expect(client.call("fail")).rejects.toThrow("offline");
	const controller = new AbortController();
	const cancelled = client.call("cancel", controller.signal);
	controller.abort(Error("left"));
	await expect(cancelled).rejects.toThrow("left");
	await expect(client.call("next")).rejects.toThrow(/closed/);
	const peer = createCallClient<string>(() => {});
	const pending = peer.call("next");
	client.receive({ kind: "result", seq: 2, result: "late" });
	peer.close();
	await expect(pending).rejects.toThrow(/closed/);
	await expect(client.call("after")).rejects.toThrow(/closed/);

	const released = Promise.withResolvers<void>();
	const reply = vi.fn();
	const run = vi.fn(async (text: string, signal: AbortSignal) => {
		if (text === "hold") await released.promise;
		signal.throwIfAborted();
		return text;
	});
	const handler = createCallHandler(run, reply);
	const call: CallRequest<string> = { kind: "call", seq: 1, request: "one" };
	await handler.receive(call);
	await handler.receive(call);
	await handler.receive({ ...call, seq: 0.5 });
	const late = handler.receive({ ...call, seq: 2, request: "hold" });
	handler.close();
	expect(run.mock.calls[1]?.[1].aborted).toBe(true);
	released.resolve();
	await late;
	await handler.receive({ ...call, seq: 3 });
	expect(run).toHaveBeenCalledTimes(2);
	expect(reply).toHaveBeenCalledTimes(1);
});

it("settles an ordered call even when the rejection cannot be stringified", async () => {
	const reply = vi.fn();
	const handler = createCallHandler(async () => {
		throw Object.create(null);
	}, reply);
	await handler.receive({ kind: "call", seq: 1, request: "fail" });
	expect(reply).toHaveBeenCalledWith({ kind: "result", seq: 1, error: expect.any(String) });
});

it("does not cancel a call whose send already failed", async () => {
	const abort = new AbortController();
	const frames: CallRequest<string>[] = [];
	const client = createCallClient<string>((message) => {
		if (message.kind === "call") throw new Error("not sent");
		frames.push(message);
	});
	const failed = client.call("example", abort.signal);
	abort.abort();
	await expect(failed).rejects.toThrow("not sent");
	expect(frames).toEqual([]);
});

it("buffers a bounded burst and never sends cancelled, queued or orphaned calls", async () => {
	const sent: CallRequest<string>[] = [];
	const client = createCallClient<string>((frame) => sent.push(frame), { maxInFlight: 1, maxQueued: 2 });
	const queued = new AbortController();
	const active = new AbortController();
	const first = client.call("one", active.signal);
	const second = client.call("two", queued.signal);
	const third = client.call("three");
	expect(sent).toEqual([{ kind: "call", request: "one", seq: 1 }]);
	await expect(client.call("overflow")).rejects.toThrow(/queue full/);
	queued.abort(Error("withdrawn"));
	await expect(second).rejects.toThrow("withdrawn");
	const fourth = client.call("four");
	active.abort(Error("suspended"));
	await expect(first).rejects.toThrow("suspended");
	expect(sent.slice(1)).toEqual([
		{ kind: "abort", seq: 1 },
		{ kind: "call", seq: 3, request: "three" },
	]);
	client.receive({ kind: "result", seq: 4, result: "not delivered" });
	const fifth = client.call("five");
	client.receive({ kind: "result", seq: 3, result: "done" });
	await expect(third).resolves.toBe("done");
	expect(sent.at(-1)).toEqual({ kind: "call", seq: 4, request: "four" });
	client.close();
	await expect(fourth).rejects.toThrow(/closed/);
	await expect(fifth).rejects.toThrow(/closed/);
	expect(sent).toHaveLength(4);
});

it("advances after asynchronous send failures and accepts synchronous replies without recursion", async () => {
	const client = createCallClient<number>(
		async (frame) => {
			if (frame.kind === "abort") throw Error("disconnected");
			if (frame.request === 0) throw Error("write failed");
			if (frame.request > 0) client.receive({ kind: "result", seq: frame.seq, result: frame.request });
		},
		{ maxInFlight: 1, maxQueued: 2 },
	);
	const failed = client.call(0);
	const next = client.call(1);
	await expect(failed).rejects.toThrow("write failed");
	await expect(next).resolves.toEqual(1);
	const abort = new AbortController();
	const stuck = client.call(-1, abort.signal);
	const stalled = client.call(-2);
	abort.abort();
	await expect(stuck).rejects.toThrow();
	await expect(stalled).rejects.toThrow(/closed/);
});

it("bounds incoming calls even if the peer ignores flow control and the job ignores cancellation", async () => {
	const release = Promise.withResolvers<string>();
	const send = vi.fn();
	const run = vi.fn(async (request: string) => (request === "hold" ? release.promise : request));
	const handler = createCallHandler(run, send, { maxInFlight: 1 });
	const held = handler.receive({ kind: "call", seq: 1, request: "hold" });
	await handler.receive({ kind: "abort", seq: 1 });
	await handler.receive({ kind: "call", seq: 2, request: "skip" });
	expect(run).toHaveBeenCalledTimes(1);
	expect(send).toHaveBeenCalledWith({ kind: "result", seq: 2, error: expect.stringMatching(/busy/) });
	release.resolve("ignored");
	await held;
	await handler.receive({ kind: "call", seq: 2, request: "replay" });
	await handler.receive({ kind: "call", seq: 3, request: "fresh" });
	expect(send).toHaveBeenCalledTimes(2);
	expect(send).toHaveBeenLastCalledWith({ kind: "result", seq: 3, result: "fresh" });
});

it("validates queue bounds and supports disabling the backlog", async () => {
	expect(() => createCallClient(vi.fn(), { maxQueued: -1 })).toThrow(RangeError);
	expect(() => createCallClient(vi.fn(), { maxInFlight: 0 })).toThrow(RangeError);
	expect(() => createCallHandler(vi.fn(), vi.fn(), { maxInFlight: 1.1 })).toThrow(RangeError);
	const client = createCallClient(vi.fn(), { maxInFlight: 1, maxQueued: 0 });
	const held = client.call("held");
	await expect(client.call("second")).rejects.toThrow(/queue full/);
	client.close();
	await expect(held).rejects.toThrow(/closed/);
});

it("routes interim updates without settling a call or letting a late writer reach a new request", async () => {
	const events: string[] = [];
	let late: (message: string) => void = () => {};
	const held = Promise.withResolvers<void>();
	const client = createCallClient<string, string>((frame): Promise<void> => handler.receive(frame));
	const handler = createCallHandler<string, string>(
		async (name, signal, report) => {
			report(name);
			if (name === "wait") {
				late = report;
				await held.promise;
				if (!signal.aborted) report("finished");
			}
			return name.length;
		},
		(reply) => client.receive(reply),
	);
	const cancel = new AbortController();
	const pending = client.call("wait", cancel.signal, (text) => events.push(text));
	expect(events).toEqual(["wait"]);
	const failing = vi.fn(() => {
		throw new Error("observer error");
	});
	await expect(client.call("urgent", undefined, failing)).resolves.toBe(6);
	expect(failing).toHaveBeenCalledExactlyOnceWith("urgent");
	late("waiting");
	expect(events).toEqual(["wait", "waiting"]);
	cancel.abort(new Error("stopped"));
	late("obsolete");
	held.resolve();
	await expect(pending).rejects.toThrow("stopped");
	await expect(client.call("plain")).resolves.toBe(5);
	late("too late");
	client.receive({ kind: "progress", seq: 1, progress: "misdirected" });
	expect(events).toEqual(["wait", "waiting"]);
	handler.close();
	client.close();
});

it("does not cancel a later call when an earlier reply beats its write error", async () => {
	const send = Promise.withResolvers<void>();
	const sent: number[] = [];
	const client = createCallClient<string>(
		(frame) => {
			sent.push(frame.seq);
			return frame.seq === 1 ? send.promise : undefined;
		},
		{ maxInFlight: 1 },
	);
	const a = client.call("one"),
		b = client.call("two"),
		c = client.call("three");
	client.receive({ kind: "result", seq: 1, result: "saved" });
	send.reject(new Error("outdated"));
	await expect(a).resolves.toBe("saved");
	expect(sent).toEqual([1, 2]);
	client.receive({ kind: "result", seq: 2, result: "second" });
	client.receive({ kind: "result", seq: 3, result: "last" });
	await expect(Promise.all([b, c])).resolves.toEqual(["second", "last"]);
});
