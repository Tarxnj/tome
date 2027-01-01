import { getEventListeners } from "node:events";
import { expect, it, vi } from "vitest";
import { createHeldView } from "@tome/kit/client";
import { memoryState } from "@tome/kit/state";
import { TerminalScope, TerminalDraft, TerminalEditPending, launchTerminal } from "@tome/kit/terminal";
import { terminal } from "./fixtures/terminal.ts";
import { setImmediate as tick } from "node:timers/promises";

it("drops hidden live views, shares watches between screens and preserves explicit reads", async () => {
	const scope = new TerminalScope();
	const changed = vi.fn();
	scope.subscribe(changed);
	const release = vi.fn();
	const view = createHeldView(async () => ({ value: "Budget", release }));
	let open = true;
	const page = () =>
		scope.bind(
			(read) => ({
				title: open ? read(view).status : "Home",
				lines: [],
				status: "Ready",
			}),
			async () => {},
		);
	const first = page(),
		second = page();
	const subscribe = vi.spyOn(view, "subscribe");
	await first.read(scope.signal);
	await second.read(scope.signal);
	await tick();
	expect(subscribe).toHaveBeenCalledOnce();
	expect((await first.read(scope.signal)).title).toBe("ready");
	open = false;
	await first.read(scope.signal);
	expect(release).not.toHaveBeenCalled();
	await second.read(scope.signal);
	expect(release).toHaveBeenCalledOnce();
	scope.read(view);
	await tick();
	open = true;
	await first.read(scope.signal);
	open = false;
	await first.read(scope.signal);
	expect(release).toHaveBeenCalledOnce();
	scope.close();
	expect(release).toHaveBeenCalledTimes(2);
});

it("keeps the newest screen when a synchronous subscription redraw switches pages", async () => {
	const scope = new TerminalScope();
	const first = vi.fn();
	const second = vi.fn();
	const previous = {
		getSnapshot: () => "Previous",
		subscribe(redraw: () => void) {
			redraw();
			return first;
		},
	};
	const next = { getSnapshot: () => "Next", subscribe: () => second };
	let view = previous;
	const app = scope.bind(
		(read) => ({ title: read(view), lines: [], status: "Ready" }),
		async () => {},
	);
	const titles: string[] = [];
	scope.subscribe(() => {
		view = next;
		void app.read(scope.signal).then((screen) => titles.push(screen.title));
	});
	try {
		await app.read(scope.signal);
		await tick();
		expect(titles).toEqual(["Next"]);
		expect(first).toHaveBeenCalledOnce();
		expect(second).not.toHaveBeenCalled();
	} finally {
		scope.close();
	}
	expect(first).toHaveBeenCalledOnce();
	expect(second).toHaveBeenCalledOnce();
});

it("reads host registries directly and releases them after the screen changes", async () => {
	const scope = new TerminalScope(),
		invalidate = vi.fn(),
		stop = vi.fn();
	let refresh = () => {};
	const source = {
		snapshot: () => ["pin", "copy"],
		subscribe(fn: () => void) {
			refresh = fn;
			return stop;
		},
	};
	scope.subscribe(invalidate);
	let show = true;
	const page = scope.bind(
		(read) => ({ title: "Actions", lines: show ? read(source) : [], status: "Ready" }),
		async () => {},
	);
	expect((await page.read(scope.signal)).lines).toEqual(["pin", "copy"]);
	refresh();
	expect(invalidate).toHaveBeenCalledOnce();
	show = false;
	await page.read(scope.signal);
	refresh();
	expect(invalidate).toHaveBeenCalledOnce();
	expect(stop).toHaveBeenCalledOnce();
	scope.close();
	expect(stop).toHaveBeenCalledOnce();
});

it("follows multiple stores and host events, then releases every owned resource on terminal exit", async () => {
	const scope = new TerminalScope();
	const title = memoryState("Notes"),
		count = memoryState(1);
	const release = vi.fn();
	let emit = () => {};
	scope.own(release);
	scope.listen((invalidate) => {
		emit = invalidate;
		return release;
	});
	const io = terminal();
	const app = scope.bind(
		(read) => ({ title: read(title), lines: [String(read(count))], status: "Ready" }),
		async () => {},
	);
	const done = launchTerminal(app, io);
	try {
		await tick();
		expect(io.frames()).toContain("Notes\r\n1");
		title.set("Drafts");
		count.set(2);
		emit();
		await tick();
		expect(io.frames()).toContain("Drafts\r\n2");
	} finally {
		io.input.write("\x03");
		await done;
	}
	scope.close();
	expect(scope.signal.aborted).toBe(true);
	expect(release).toHaveBeenCalledTimes(2);
	expect(() => scope.read(title)).toThrow();
});

it("rolls a rejected edit back to the latest server value after a reconnect", async () => {
	const source = memoryState("saved");
	const pending = Promise.withResolvers<void>();
	const draft = new TerminalDraft(source, async () => pending.promise);
	const changes: string[] = [];
	const stop = draft.subscribe(() => changes.push(draft.getSnapshot().value));
	try {
		const sent = draft.change("local");
		expect(draft.getSnapshot()).toEqual({ status: "saving", value: "local" });
		source.set("server after reconnect");
		expect(draft.getSnapshot().value).toBe("local");
		await expect(draft.change("second")).rejects.toBeInstanceOf(TerminalEditPending);
		const refused = new Error("Edit declined");
		pending.reject(refused);
		await expect(sent).rejects.toBe(refused);
		expect(draft.getSnapshot()).toEqual({ status: "failed", value: "server after reconnect", error: refused });
		expect(changes.at(-1)).toBe("server after reconnect");
		source.set("new server");
		expect(draft.getSnapshot().value).toBe("new server");
	} finally {
		stop();
		draft.close();
	}
});

it("keeps immutable optimistic values and shows the canonical acknowledgement", async () => {
	const source = memoryState({ title: "before" });
	const gate = Promise.withResolvers<void>();
	const draft = new TerminalDraft(source, async (value) => {
		await gate.promise;
		source.set({ title: value.title.trim() });
	});
	try {
		const next = { title: "  Edited  " };
		const sent = draft.change(next);
		next.title = "mutated";
		expect(draft.getSnapshot().value.title).toBe("  Edited  ");
		gate.resolve();
		await sent;
		expect(draft.getSnapshot()).toEqual({ status: "ready", value: { title: "Edited" } });
	} finally {
		draft.close();
	}
});

it("aborts a scoped edit and ignores its completion after disposal", async () => {
	const scope = new TerminalScope();
	const source = memoryState("before");
	const gate = Promise.withResolvers<void>();
	let signal: AbortSignal | undefined;
	const draft = scope.draft(source, async (_, current) => {
		signal = current;
		await gate.promise;
	});
	const changed = vi.fn();
	draft.subscribe(changed);
	const sent = draft.change("pending");
	scope.close();
	expect(signal?.aborted).toBe(true);
	const calls = changed.mock.calls.length;
	gate.resolve();
	await expect(sent).rejects.toThrow();
	expect(changed).toHaveBeenCalledTimes(calls);
	expect(() => draft.getSnapshot()).toThrow();
});

it("detaches watches if acquisition fails and completes remaining cleanup after one disposer throws", () => {
	const scope = new TerminalScope();
	const clean = vi.fn();
	scope.own(clean);
	scope.own(() => {
		throw new Error("cleanup");
	});
	scope.own(clean);
	expect(() => scope.close()).toThrow(AggregateError);
	expect(clean).toHaveBeenCalledTimes(2);
	scope.close();
});

it("reports a failing draft disposer to the scope owner and still releases earlier watches", () => {
	const scope = new TerminalScope();
	const clean = vi.fn();
	const detach = vi.fn(() => {
		throw new Error("draft release");
	});
	scope.own(clean);
	scope.draft({ getSnapshot: () => 1, subscribe: () => detach }, async () => {});
	expect(() => scope.close()).toThrow(AggregateError);
	expect(clean).toHaveBeenCalledOnce();
	expect(detach).toHaveBeenCalledOnce();
	scope.close();
});

it("detaches drafts if the owner exits during subscription or while a draft is open", () => {
	const scope = new TerminalScope();
	const stop = vi.fn();
	const write = vi.fn(async () => {});
	expect(() =>
		scope.draft(
			{
				getSnapshot: () => "present",
				subscribe() {
					scope.close();
					return stop;
				},
			},
			write,
		),
	).toThrow();
	expect(stop).toHaveBeenCalledOnce();
	const controller = new AbortController();
	const draft = new TerminalDraft({ getSnapshot: () => "present", subscribe: () => stop }, write, {
		signal: controller.signal,
	});
	const reason = new Error("left");
	controller.abort(reason);
	expect(() => draft.getSnapshot()).toThrow(reason);
	draft.close();
	expect(stop).toHaveBeenCalledTimes(2);
});

it("releases the terminal and stops sending when the scope owner closes", async () => {
	const owner = new AbortController();
	const scope = new TerminalScope({ signal: owner.signal });
	const io = terminal();
	const submit = vi.fn(async () => {});
	const done = launchTerminal(
		scope.bind(() => ({ title: "A", lines: [], status: "Connected" }), submit),
		io,
	);
	try {
		await tick();
		expect(io.input.isRaw).toBe(true);
		owner.abort();
		io.input.write("after\r");
		await tick();
		expect(io.input.isRaw).toBe(false);
		expect(submit).not.toHaveBeenCalled();
	} finally {
		io.input.write("\x03");
		await done;
	}
});

it("disposes a source that closes its terminal during the initial subscription", () => {
	const scope = new TerminalScope();
	const release = vi.fn();
	const snapshot = vi.fn();
	const source = {
		snapshot,
		subscribe() {
			scope.close();
			return release;
		},
	};
	expect(() => scope.read(source)).toThrow(expect.objectContaining({ name: "AbortError" }));
	expect(release).toHaveBeenCalledOnce();
	expect(snapshot).not.toHaveBeenCalled();
});

it("shares an eager source when a redraw reads it immediately and retries a failed subscription", () => {
	const scope = new TerminalScope();
	let opened = 0;
	const close = vi.fn();
	const source = {
		getSnapshot: () => 42,
		subscribe(changed: () => void) {
			opened++;
			if (opened === 1) throw new Error("offline");
			if (opened === 2) changed();
			return close;
		},
	};
	const frames: number[] = [];
	scope.subscribe(() => frames.push(scope.read(source)));
	try {
		expect(() => scope.read(source)).toThrow("offline");
		expect(scope.read(source)).toBe(42);
		expect(frames).toEqual([42]);
		expect(opened).toBe(2);
	} finally {
		scope.close();
	}
	expect(close).toHaveBeenCalledOnce();
});

it("does not start a write if a saving listener ends the edit", async () => {
	const scope = new TerminalScope();
	const write = vi.fn(async () => {});
	const draft = scope.draft(memoryState("old"), write);
	draft.subscribe(() => scope.close());
	await expect(draft.change("new")).rejects.toThrow();
	expect(write).not.toHaveBeenCalled();
});

it("releases a pending plain snapshot on cancellation even if the reader ignores its signal", async () => {
	const io = terminal();
	const owner = new AbortController();
	const gate = Promise.withResolvers<void>();
	const close = vi.fn();
	const error = new Error("closed");
	const done = launchTerminal(
		{
			signal: owner.signal,
			close,
			async read() {
				await gate.promise;
				return { title: "Late", lines: [], status: "" };
			},
			async submit() {},
		},
		{ ...io, mode: "plain", signal: new AbortController().signal },
	);
	owner.abort(error);
	const outcome = await Promise.race([done.catch((error: unknown) => error), tick()]);
	gate.resolve();
	await done.catch(() => {});
	expect(outcome).toBe(error);
	expect(close).toHaveBeenCalledOnce();
	expect(io.frames()).toBe("");
});

it("refuses direct reads and submissions through a closed binding", async () => {
	const scope = new TerminalScope();
	const signal = new AbortController().signal;
	const submit = vi.fn(async () => {});
	const app = scope.bind((_, size) => ({ title: "Size", lines: [JSON.stringify(size)], status: "Online" }), submit);
	expect((await app.read(signal)).lines).toEqual([JSON.stringify({ columns: 80, rows: 24 })]);
	app.close();
	await expect(app.read(signal)).rejects.toThrow();
	await expect(app.submit("late", signal)).rejects.toThrow();
	expect(submit).not.toHaveBeenCalled();
});

it("cancels a bound command when the owner leaves or the caller cancels", async () => {
	const scope = new TerminalScope();
	const pending = Promise.withResolvers<void>();
	const received: AbortSignal[] = [];
	const send = async (_line: string, signal: AbortSignal) => {
		received.push(signal);
		await pending.promise;
		signal.throwIfAborted();
	};
	const app = scope.bind(() => ({ title: "App", lines: [], status: "Ready" }), send);
	const call = new AbortController();
	const first = app.submit("first", call.signal);
	const reason = new Error("cancelled");
	call.abort(reason);
	const cancelled = app.submit("cancelled", call.signal);
	const second = app.submit("second", new AbortController().signal);
	scope.close();
	pending.resolve();
	const results = await Promise.allSettled([first, cancelled, second]);
	expect(received).toHaveLength(2);
	expect(received.every((signal) => signal.aborted)).toBe(true);
	expect(results).toMatchObject([
		{ status: "rejected", reason },
		{ status: "rejected", reason },
		{ status: "rejected", reason: scope.signal.reason },
	]);
});

it.each(["caller", "scope"])(
	"keeps the first cancellation reason until a command and draft settle (%s first)",
	async (first) => {
		const scope = new TerminalScope();
		const caller = new AbortController();
		const pending = Promise.withResolvers<void>();
		const send = async (_text: string, signal: AbortSignal) => {
			await pending.promise;
			signal.throwIfAborted();
		};
		const terminal = scope.bind(() => ({ title: "Notes", lines: [], status: "Ready" }), send);
		const draft = scope.draft(memoryState("saved"), send);
		const command = terminal.submit("save", caller.signal);
		const change = draft.change("new", caller.signal);
		if (first === "scope") scope.close();
		caller.abort(new Error("cancelled by user"));
		scope.close();
		pending.resolve();
		const reason = first === "caller" ? caller.signal.reason : scope.signal.reason;
		await Promise.all([
			expect(command).rejects.toBe(reason),
			first === "caller"
				? expect(change).rejects.toBe(reason)
				: expect(change).rejects.toMatchObject({ name: "AbortError" }),
		]);
	},
);

it("detaches terminal cancellation listeners after success and before a cancelled callback returns", async () => {
	const scope = new TerminalScope();
	const caller = new AbortController();
	const hold = Promise.withResolvers<void>();
	const terminal = scope.bind(
		() => ({ title: "Notes", lines: [], status: "Ready" }),
		async (line) => {
			if (line === "wait") await hold.promise;
		},
	);
	await terminal.submit("now", caller.signal);
	expect(getEventListeners(scope.signal, "abort")).toHaveLength(0);
	expect(getEventListeners(caller.signal, "abort")).toHaveLength(0);
	const pending = terminal.submit("wait", caller.signal);
	caller.abort();
	try {
		expect(getEventListeners(scope.signal, "abort")).toHaveLength(0);
	} finally {
		hold.resolve();
		await pending;
		scope.close();
	}
});

it("immediately disposes late subscriptions and ignores queued redraws after closing", () => {
	const closed = new TerminalScope({ signal: AbortSignal.abort() });
	const release = vi.fn();
	const stop = closed.own(release);
	stop();
	expect(release).toHaveBeenCalledOnce();
	const scope = new TerminalScope();
	const draw = vi.fn();
	scope.subscribe(draw);
	let queued = () => {};
	scope.listen((refresh) => {
		queued = refresh;
		return release;
	});
	scope.close();
	queued();
	expect(draw).not.toHaveBeenCalled();
	expect(release).toHaveBeenCalledTimes(2);
});

it("unsubscribes if the session ends while connecting and skips a cancelled edit", async () => {
	const stop = vi.fn();
	const write = vi.fn(async () => {});
	const parent = new AbortController();
	const closed = new TerminalDraft(
		{
			getSnapshot: () => "before",
			subscribe() {
				parent.abort();
				return stop;
			},
		},
		write,
		{ signal: parent.signal },
	);
	expect(stop).toHaveBeenCalledOnce();
	expect(() => closed.getSnapshot()).toThrow();
	const open = new TerminalDraft(memoryState("before"), write);
	try {
		const reason = new Error("replaced");
		await expect(open.change("after", AbortSignal.abort(reason))).rejects.toBe(reason);
		expect(open.getSnapshot()).toEqual({ status: "ready", value: "before" });
		expect(write).not.toHaveBeenCalled();
	} finally {
		open.close();
	}
});
