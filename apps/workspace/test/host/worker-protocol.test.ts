import { objectInbox } from "@tome/kit/objects";
import { serveProcessSamples } from "@tome/kit/workers";
import { EventEmitter } from "node:events";
import { it, expect, vi, afterEach } from "vitest";
import { expectPresent } from "../../../../test/expect-present.ts";
import {
	localSessionLauncher,
	type SessionEvent,
	type SessionCommand,
	type SessionHost,
} from "../../src/workers/session-workers.js";
import { createCallClient } from "@tome/kit/calls";
import { sessionComputer, type HostCall } from "../../src/workers/session-services.js";

const fork = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", async (importOriginal) => ({
	...(await importOriginal<typeof import("node:child_process")>()),
	fork,
}));

function workerPair(policy?: SessionHost["policy"]) {
	const child = Object.assign(new EventEmitter(), {
		connected: true,
		kill: vi.fn(),
		send: vi.fn<(message: SessionCommand) => void>(),
	});
	fork.mockReturnValueOnce(child);
	const renew = vi.fn(async () => {});
	const management = {
		allowed: vi.fn(async () => true),
		invoke: vi.fn<NonNullable<SessionHost["management"]>["invoke"]>(async () => ({ text: "Queued", isError: false })),
	};
	const sessionKey = Buffer.alloc(32, 7);
	const launch = localSessionLauncher(sessionKey);
	const worker = launch(51, {
		...(policy && { policy }),
		settings: {
			...(policy && { policyFile: "policy.json", shortcutsFile: "keys.json" }),
			dataDir: "unused",
			files: [],
			isolate: false,
			maxSubagentDepth: 4,
			preview: false,
			management: true,
			disabledExtensions: [],
		},
		apps: {
			sources: [],
			async invoke() {
				throw new Error("Unexpected app");
			},
		},
		renew,
		management,
		computer: sessionComputer(
			async () => {
				throw new Error("Unexpected device");
			},
			() => {},
		),
		receive: vi.fn(),
		runnable: async () => [],
		exited: async () => {},
	});
	const change = expectPresent(worker.changeModules);
	const receive = (event: SessionEvent) => child.emit("message", event);
	const stop = (code = 1) => {
		child.connected = false;
		child.emit("close", code);
	};
	return { worker, child, renew, management, change, receive, stop, sessionKey };
}
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

it("sends the unlocked key only at startup and keeps it out of shared settings", () => {
	const { worker, child, sessionKey, stop } = workerPair();
	try {
		worker.reload();
		const frames = child.send.mock.calls.map(([frame]) => frame);
		expect(frames).toMatchObject([{ kind: "start", sessionKey }, { kind: "reload" }]);
		expect(frames[0]).not.toHaveProperty("settings.sessionKey");
		expect(frames[1]).not.toHaveProperty("sessionKey");
	} finally {
		stop();
	}
});

it("sends only workspace rules to the worker and releases the policy subscription on exit", () => {
	const observers = new Set<() => void>();
	let askFirst = true;
	const { child, stop } = workerPair({
		read: () => ({
			version: 1,
			label: "Studio",
			scopes: { workspace: { locks: { askFirst } }, shortcuts: { locks: { palette: "Alt+G" } } },
		}),
		subscribe(changed) {
			observers.add(changed);
			return () => observers.delete(changed);
		},
	});
	try {
		const start = expectPresent(child.send.mock.calls[0])[0];
		if (start.kind !== "start") throw new Error("Expected a startup message");
		expect(start.settings).not.toHaveProperty("policyFile");
		expect(start.settings).not.toHaveProperty("shortcutsFile");
		expect(start.policy).toEqual({ version: 1, scopes: { workspace: { locks: { askFirst } } } });
		askFirst = false;
		for (const notify of observers) notify();
		expect(child.send).toHaveBeenLastCalledWith(
			{ kind: "policy", document: { version: 1, scopes: { workspace: { locks: { askFirst } } } } },
			expect.any(Function),
		);
	} finally {
		stop();
	}
	expect(observers.size).toBe(0);
});

it("keeps the first update pending when a second caller attempts an overlapping change", async () => {
	vi.useFakeTimers();
	const { change, child, receive, stop } = workerPair();
	try {
		const first = change({ phase: "stage", files: ["tools.mjs"] });
		const second = change({ phase: "stage", files: ["files.mjs"] });
		const outcomes = Promise.allSettled([first, second]);
		receive({ kind: "modules", seq: 1 });
		receive({ kind: "modules", seq: 2 });
		await vi.advanceTimersByTimeAsync(12000);
		expect(child.send.mock.calls.filter(([frame]) => frame.kind === "modules")).toHaveLength(1);
		expect(await outcomes).toMatchObject([
			{ status: "fulfilled" },
			{ status: "rejected", reason: new Error("Chat worker is already updating extensions.") },
		]);
		expect(child.kill).not.toHaveBeenCalled();
	} finally {
		stop();
	}
});

it("discards a timed-out worker, even when an outdated acknowledgement arrives", async () => {
	vi.useFakeTimers();
	const { child, change, receive, stop, worker } = workerPair();
	const update = expect(change({ phase: "stage", files: [] })).rejects.toThrow("timed out");
	receive({ kind: "modules", seq: 0 });
	await vi.advanceTimersByTimeAsync(10000);
	expect(child.kill).toHaveBeenCalledWith("SIGKILL");
	await update;
	await expect(change({ phase: "activate" })).rejects.toThrow("closing");
	stop();
	expect(await worker.done).toBe(true);
	await expect(change({ phase: "activate" })).rejects.toThrow("closing");
});

it("only forwards device work and permission checks for the worker's own conversation", async () => {
	const { child, management, receive, stop } = workerPair();
	const client = createCallClient<HostCall, string>(receive);
	child.send.mockImplementation((reply) => {
		if (reply.kind === "result" || reply.kind === "progress") client.receive(reply);
	});
	const channel = "owner-chat";
	const allowed = (conversation: number) => client.call({ method: "canManage", conversation, channel });
	const manage = (conversation: number, signal?: AbortSignal) =>
		client.call(
			{
				method: "management",
				call: {
					conversation,
					channel,
					run: "run",
					call: "call",
					request: { action: "disable", plugin: "preview" },
				},
			},
			signal,
		);
	try {
		await expect(allowed(52)).rejects.toThrow("another conversation");
		await expect(manage(52)).rejects.toThrow("another conversation");
		await expect(client.call({ method: "widget", request: { conversation: 52, channel } })).rejects.toThrow(
			"another conversation",
		);
		expect(management.allowed).not.toHaveBeenCalled();
		expect(management.invoke).not.toHaveBeenCalled();
		await expect(allowed(51)).resolves.toBe(true);
		await expect(manage(51)).resolves.toEqual({ text: "Queued", isError: false });
		expect(management.allowed).toHaveBeenCalledWith(channel, 51);
		expect(management.invoke).toHaveBeenCalledWith(
			expect.objectContaining({ conversation: 51, channel }),
			expect.any(AbortSignal),
		);

		management.invoke.mockResolvedValueOnce({ text: "Build failed", isError: true });
		await expect(manage(51)).resolves.toEqual({ text: "Build failed", isError: true });
		const active = Promise.withResolvers<AbortSignal>();
		management.invoke.mockImplementationOnce(async (_request, signal) => {
			if (!signal) throw new Error("Missing worker cancellation");
			active.resolve(signal);
			return new Promise((resolve) =>
				signal.addEventListener("abort", () => resolve({ text: "Cancelled", isError: true }), { once: true }),
			);
		});
		const controller = new AbortController();
		const pending = manage(51, controller.signal);
		const remote = await active.promise;
		controller.abort(new Error("Stopped"));
		await expect(pending).rejects.toThrow(/Stopped|abort/i);
		expect(remote.aborted).toBe(true);
	} finally {
		client.close();
		stop();
	}
});

it("forwards credential renewal and retires the worker when its reply cannot be sent", async () => {
	const { child, receive, renew, stop } = workerPair();
	const broken = new Error("IPC closed during reply");
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	try {
		child.send.mockImplementationOnce(() => {
			throw broken;
		});
		receive({ kind: "call", seq: 1, request: { method: "renew", provider: "local-test" } });
		await expect.poll(() => child.kill.mock.calls.length).toBe(1);
		expect(renew).toHaveBeenCalledWith("local-test", expect.any(AbortSignal));
		expect(warning).toHaveBeenCalledWith(broken);
	} finally {
		stop();
	}
});

it("does not kill a healthy worker when the update could not be sent", async () => {
	vi.useFakeTimers();
	const { child, receive, change, stop } = workerPair();
	try {
		child.send.mockImplementationOnce(() => {
			throw new Error("Cannot serialize");
		});
		await expect(change({ phase: "stage", files: [] })).rejects.toThrow("Cannot serialize");
		const retry = change({ phase: "stage", files: [] });
		receive({ kind: "modules", seq: 2 });
		await retry;
		await vi.advanceTimersByTimeAsync(12000);
		expect(child.kill).not.toHaveBeenCalled();
	} finally {
		stop();
	}
});

it("stops a worker that never finishes startup and waits for its exit", async () => {
	vi.useFakeTimers();
	const { child, worker, change, receive, stop } = workerPair();
	const exited = vi.fn();
	void worker.done.then(exited);
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	try {
		await vi.advanceTimersByTimeAsync(29_999);
		expect(child.kill).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		expect(child.kill).toHaveBeenCalledWith("SIGKILL");
		expect(warning).toHaveBeenCalledWith(expect.stringContaining("startup"));
		expect(exited).not.toHaveBeenCalled();
		receive({ kind: "ready" });
		await expect(change({ phase: "activate" })).rejects.toThrow("closing");
	} finally {
		stop(0);
	}
	expect(await worker.done).toBe(true);
});

it("terminates once when the startup and module deadlines expire before the child exits", async () => {
	vi.useFakeTimers();
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const { child, worker, change, stop } = workerPair();
	try {
		await vi.advanceTimersByTimeAsync(20_001);
		const update = expect(change({ phase: "stage", files: [] })).rejects.toThrow("timed out");
		await vi.advanceTimersByTimeAsync(10_000);
		await update;
		expect(warning).toHaveBeenCalledWith(expect.stringContaining("startup"));
		expect(child.kill).toHaveBeenCalledExactlyOnceWith("SIGKILL");
	} finally {
		stop(0);
	}
	expect(await worker.done).toBe(true);
});

it("forces one exit when a pending update and repeated shutdown requests time out together", async () => {
	vi.useFakeTimers();
	const { child, worker, receive, stop, change } = workerPair();
	receive({ kind: "ready" });
	const update = expect(change({ phase: "stage", files: [] })).rejects.toThrow("timed out");
	await vi.advanceTimersByTimeAsync(7000);
	const closed = Promise.all([worker.close(), worker.close()]);
	try {
		await vi.advanceTimersByTimeAsync(2999);
		expect(child.kill).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		await update;
		expect(child.kill).toHaveBeenCalledExactlyOnceWith("SIGKILL");
	} finally {
		stop();
	}
	expect(await closed).toEqual([true, true]);
});

it("gives a requested shutdown its usual grace even just before the startup deadline", async () => {
	vi.useFakeTimers();
	const { child, worker, stop } = workerPair();
	await vi.advanceTimersByTimeAsync(29_999);
	const closed = worker.close();
	await vi.advanceTimersByTimeAsync(1);
	stop(0);
	expect(await closed).toBe(false);
	await vi.advanceTimersByTimeAsync(3000);
	expect(child.kill).not.toHaveBeenCalled();
});

it("replaces a ready worker that stops answering without abandoning its slot before exit", async () => {
	vi.useFakeTimers();
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const { child, worker, receive, stop } = workerPair();
	const exited = vi.fn();
	void worker.done.then(exited);
	try {
		receive({ kind: "ready" });
		await vi.advanceTimersByTimeAsync(89_999);
		expect(child.kill).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		expect(child.kill).toHaveBeenCalledExactlyOnceWith("SIGKILL");
		expect(warning).toHaveBeenCalledWith(expect.stringContaining("stopped responding"));
		expect(exited).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(90_000);
		expect(child.kill).toHaveBeenCalledTimes(1);
	} finally {
		stop(0);
	}
	expect(await worker.done).toBe(true);
});

it("keeps a ready worker's active host call alive past the startup deadline", async () => {
	vi.useFakeTimers();
	const { child, renew, receive, stop } = workerPair();
	const service = Promise.withResolvers<void>();
	renew.mockImplementation(() => service.promise);
	try {
		child.send.mockImplementation((frame) => {
			if (frame.kind === "heartbeat") receive({ kind: "heartbeat" });
		});
		receive({ kind: "ready" });
		receive({ kind: "call", seq: 1, request: { method: "renew", provider: "local-test" } });
		await vi.advanceTimersByTimeAsync(180_000);
		expect(child.send.mock.calls.filter(([message]) => message.kind === "heartbeat").length).toBeGreaterThan(1);
		expect(renew).toHaveBeenCalledOnce();
		expect(child.kill).not.toHaveBeenCalled();
		service.resolve();
		await vi.advanceTimersByTimeAsync(0);
		expect(child.send.mock.calls.at(-1)?.[0]).toEqual({ kind: "result", seq: 1, result: undefined });
	} finally {
		service.resolve();
		stop();
	}
});

it("correlates private worker inspection with the correct session and coalesces simultaneous readers", async () => {
	const { child, worker, receive, stop } = workerPair();
	const channel = objectInbox((frame) => receive({ kind: "inspection", frame }));
	const close = serveProcessSamples(channel);
	try {
		expect(worker.ready).toBe(false);
		receive({ kind: "ready" });
		expect(worker.ready).toBe(true);
		child.send.mockImplementation((message) => {
			if (message.kind === "inspection") channel.receive(message.frame);
		});
		const inspect = expectPresent(worker.inspect);
		const signal = new AbortController().signal;
		const [a, b] = await Promise.all([inspect(signal), inspect(signal)]);
		expect(a).toMatchObject({ pid: process.pid });
		expect(b).toBe(a);
		expect(child.send.mock.calls.filter(([m]) => m.kind === "inspection")).toHaveLength(3);
	} finally {
		close();
		stop();
	}
});

it("reports the local worker's last active revision across staging, rejection and recovery", async () => {
	const { worker, receive, change, stop } = workerPair();
	const id = "a".repeat(64);
	const before = [{ id, revision: "1".repeat(64) }];
	const after = [{ id, revision: "2".repeat(64) }];
	try {
		expect(worker.moduleRevisions).toBeUndefined();
		receive({ kind: "ready", revisions: before });
		expect(worker.moduleRevisions).toEqual(before);
		const stage = change({ phase: "stage", files: ["updated.mjs"] });
		receive({ kind: "modules", seq: 0, revisions: after });
		expect(worker.moduleRevisions).toEqual(before);
		receive({ kind: "modules", seq: 1, error: "rejected" });
		await expect(stage).rejects.toThrow("rejected");
		expect(worker.moduleRevisions).toEqual(before);
		const retry = change({ phase: "stage", files: ["updated.mjs"] });
		receive({ kind: "modules", seq: 2, revisions: after });
		await retry;
		expect(worker.moduleRevisions).toEqual(before);
		const apply = change({ phase: "activate" });
		expect(worker.moduleRevisions).toEqual(before);
		receive({ kind: "modules", seq: 3, revisions: after });
		receive({ kind: "modules", seq: 3, revisions: before });
		await apply;
		expect(worker.moduleRevisions).toEqual(after);
	} finally {
		stop();
	}
});
