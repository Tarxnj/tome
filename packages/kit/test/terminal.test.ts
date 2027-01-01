import { bindTerminalExtension } from "../src/client/terminal-extension.ts";
import { terminal } from "./fixtures/terminal.ts";
import { setImmediate as next } from "node:timers/promises";
import { CodemodeSandbox, loadQuickJSWasm } from "@tome/codemode";
import { memoryState } from "@tome/kit/state";
import { launchTerminal, launchTerminalExtension, renderTerminal, bindTerminal } from "@tome/kit/terminal";
import { expect, it, vi } from "vitest";
it("clips long rows and keeps control sequences and embedded commands out of terminal content", () => {
	const content = renderTerminal(
		{
			title: "session\x1b]0;bad\x07",
			lines: ["old", "middle", "hello world".repeat(7), "\x1b[2Jlast \rrow"],
			status: "waiting",
		},
		{ columns: 24, rows: 6 },
	);
	expect(content.join("\n")).not.toContain("\x1b");
	expect(content.join("\n")).not.toContain("\r");
	expect(content.at(-1)).toContain("waiting");
	expect(content.every((s) => s.length < 24)).toBe(true);
	expect(content.length).toBeLessThanOrEqual(5);
	expect(content.join("\n")).toContain("last");
});
const idle = {
	async read() {
		return { title: "Here", lines: [], status: "" };
	},
	async submit() {},
};

it("requires an interactive terminal and leaves the process available after cancellation", async () => {
	const abort = new AbortController();
	abort.abort();
	await launchTerminal(idle, { signal: abort.signal });
	if (!process.stdin.isTTY) await expect(launchTerminal(idle)).rejects.toThrow(/terminal/i);
});

it("edits input, handles bracketed paste, shows failures and restores the terminal", async () => {
	const tty = terminal();
	const sent: string[] = [];
	const done = launchTerminal(
		{
			async read() {
				if (sent.length === 0) throw new Error("Offline");
				return { title: "Connected", lines: sent, status: "Online" };
			},
			async submit(line) {
				sent.push(line);
				if (sent.length === 1) throw new Error("Try again");
			},
		},
		tty,
	);
	try {
		await next();
		expect(tty.input.isRaw).toBe(true);
		expect(tty.frames()).toContain("Offline");
		tty.input.write("abc\x1b[D\x7fd\x1b[C\x1b[H\x1b[3~\x1b[F\r");
		await next();
		expect(sent).toEqual(["dc"]);
		expect(tty.frames()).toContain("Try again");
		tty.input.write("\r");
		await next();
		expect(sent).toEqual(["dc", "dc"]);
		expect(tty.frames()).toContain("Online");
		tty.output.rows = 6;
		tty.output.emit("resize");
		tty.input.write("\x1b[5~\x1b[6~\x1b[200~pasted\nline\x1b[201~");
		await next();
		expect(tty.frames()).toContain("pasted line");
		expect(sent).toHaveLength(2);
	} finally {
		tty.input.write("\x15/quit\r");
		await done;
	}
	expect(tty.output.listenerCount("resize")).toBe(0);
	expect(tty.input.isRaw).toBe(false);
	expect(tty.frames().endsWith("\x1b[?1049l")).toBe(true);
});

it("does not allow a pending read to restore a previous conversation after a switch", async () => {
	const tty = terminal();
	const first = Promise.withResolvers<{ title: string; lines: string[]; status: string }>();
	let opened = false;
	const app = {
		async read() {
			return opened ? { title: "Current", lines: [], status: "ok" } : first.promise;
		},
		async submit() {
			opened = true;
		},
	};
	await expect(launchTerminal(app, { ...tty, intervalMs: 0 })).rejects.toThrow("interval");
	const done = launchTerminal(app, tty);
	try {
		tty.input.write("/open next\r");
		await next();
		first.resolve({ title: "Outdated", lines: [], status: "" });
		await next();
		expect(tty.frames()).toContain("Current");
		expect(tty.frames()).not.toContain("Outdated");
	} finally {
		tty.input.write("\x03");
		await done;
	}
});

it("stops handling keys buffered after cancellation or /quit", async () => {
	for (const exit of ["\x03", "/quit\r"]) {
		const tty = terminal();
		const sent: string[] = [];
		const done = launchTerminal(
			{
				async read() {
					return { title: "Ready", lines: [], status: "" };
				},
				async submit(line) {
					sent.push(line);
				},
			},
			tty,
		);
		tty.input.write(`${exit}late\r`);
		await done;
		expect(sent).toEqual([]);
		expect(tty.input.isRaw).toBe(false);
	}
});

it("leaves the prompt row free in small terminals and clips text on Unicode boundaries", () => {
	const screen = { title: "x🧪", lines: ["one"], status: "y🧪" };
	for (const rows of [4, 3, 2, 1]) {
		const frame = renderTerminal(screen, { columns: 3, rows });
		expect(frame.join("").isWellFormed()).toBe(true);
		expect(frame.length).toBeLessThan(rows);
	}
});

it.each(["ended", "input", "output", "finished"])(
	"releases an embedded terminal on %s stream shutdown",
	async (stream) => {
		const tty = terminal();
		const cancel = new AbortController();
		if (stream === "ended") {
			tty.input.resume();
			tty.input.end();
			await next();
		}
		const done = launchTerminal(idle, { ...tty, signal: cancel.signal });
		try {
			if (stream === "input") tty.input.destroy();
			if (stream === "output") tty.output.destroy();
			if (stream === "finished") tty.output.end();
			await next();
			expect(tty.input.isRaw).toBe(false);
			expect(tty.output.listenerCount("resize")).toBe(0);
		} finally {
			cancel.abort();
			await done;
		}
	},
);

it("keeps pasted control characters from editing the existing command", async () => {
	const tty = terminal();
	const sent: string[] = [];
	const done = launchTerminal(
		{
			...idle,
			async submit(line) {
				sent.push(line);
			},
		},
		tty,
	);
	try {
		tty.input.write("draft \x1b[200~one\x15two\x1b[201~\r");
		await next();
		expect(sent).toEqual(["draft one two"]);
	} finally {
		tty.input.write("\x03");
		await done;
	}
});

it.each(["input", "output"])("restores flowing input and releases the prompt on %s error", async (stream) => {
	const tty = terminal();
	tty.input.resume();
	const cancel = new AbortController();
	const done = launchTerminal(idle, { ...tty, signal: cancel.signal });
	const failure = new Error("disconnected");
	try {
		const disconnected = stream === "input" ? tty.input : tty.output;
		disconnected.emit("error", failure);
		await expect(done).rejects.toBe(failure);
		expect(tty.input.isRaw).toBe(false);
		expect(tty.input.readableFlowing).toBe(true);
		expect(tty.output.listenerCount("resize")).toBe(0);
	} finally {
		cancel.abort();
		await done.catch(() => {});
	}
});
it("keeps private data unread during renderer startup, cancellation and retry", async () => {
	const ready = Promise.withResolvers<Awaited<ReturnType<typeof loadQuickJSWasm>>>();
	const read = vi.fn(async () => ["ready"]);
	const prepare = vi.fn(loadQuickJSWasm).mockReturnValueOnce(ready.promise);
	vi.doMock("@tome/codemode", () => ({ CodemodeSandbox, loadQuickJSWasm: prepare }));
	try {
		const app = await bindTerminalExtension({
			source: 'return {title:"Startup", lines:load("view"), status:"Connected"}',
			read,
			submit: idle.submit,
		});
		try {
			const startup = app.read(new AbortController().signal);
			ready.reject(new Error("Startup failed"));
			await expect(startup).rejects.toThrow("Startup failed");
			const next = new AbortController();
			const pending = app.read(next.signal);
			next.abort();
			await expect(pending).rejects.toBe(next.signal.reason);
			expect(read).not.toHaveBeenCalled();
			await expect(app.read(new AbortController().signal)).resolves.toMatchObject({ lines: ["ready"] });
			expect(read).toHaveBeenCalledOnce();
		} finally {
			await app.close();
		}
	} finally {
		vi.doUnmock("@tome/codemode");
	}
});

it("runs only layout code in an isolated VM and submits input through the trusted client", async () => {
	const tty = terminal();
	const controller = new AbortController();
	const requests: string[] = [];
	const finished = launchTerminalExtension(
		{
			source: `return {title: "Isolated",lines:[typeof process, typeof fetch, typeof require, String(ALL_TOOLS.length), ...load("view")],status:"Ready"}`,
			read: async () => [...requests],
			submit: async (line) => {
				requests.push(line);
			},
		},
		{ ...tty, signal: controller.signal, intervalMs: 60000 },
	);
	try {
		await vi.waitFor(() => expect(tty.frames()).toContain("Isolated"), { timeout: 5000 });
		expect(tty.frames()).toContain("undefined\r\nundefined\r\nundefined\r\n0");
		tty.input.write("send\r");
		await vi.waitFor(() => expect(tty.frames()).toContain("\r\nsend\r\n"), { timeout: 5000 });
		expect(requests).toEqual(["send"]);
	} finally {
		controller.abort();
		await finished;
	}
	expect(tty.input.isRaw).toBe(false);
});
it("rejects a terminal renderer that returns an invalid screen and handles a runaway extension", async () => {
	for (const [source, message] of [
		["return {lines:[2]}", "Invalid terminal screen"],
		["while (true) {}", "Terminal extension timed out"],
	] as const) {
		const tty = terminal();
		const controller = new AbortController();
		const finished = launchTerminalExtension(
			{ source, read: async () => null, submit: idle.submit },
			{ ...tty, signal: controller.signal, intervalMs: 60000 },
		);
		try {
			await vi.waitFor(() => expect(tty.frames()).toContain(message), {
				timeout: 5500,
			});
		} finally {
			controller.abort();
			await finished;
		}
		expect(tty.input.isRaw).toBe(false);
	}
}, 15000);

it("restores the terminal when the owner cancels on the first output", async () => {
	const tty = terminal();
	const controller = new AbortController();
	tty.output.once("data", () => controller.abort());
	const read = vi.fn(idle.read);
	const done = launchTerminal({ ...idle, read }, { ...tty, signal: controller.signal });
	try {
		await next();
		expect(tty.input.isRaw).toBe(false);
		expect(tty.output.listenerCount("resize")).toBe(0);
		expect(read).not.toHaveBeenCalled();
	} finally {
		tty.input.write("\x03");
		await done;
	}
});

it("repaints a subscribed view with the latest value and detaches on terminal exit", async () => {
	const tty = terminal();
	const value = memoryState("draft");
	const submit = vi.fn(async (text) => value.set(text));
	const render = vi.fn((text: string) => ({ title: "Notes", lines: [text], status: "ready" }));
	const finished = launchTerminal(bindTerminal(value, render, submit), {
		...tty,
		intervalMs: 60_000,
		theme: { title: 37, prompt: 25 },
	});
	try {
		await next();
		expect(tty.frames()).toContain("\x1b[38;5;37mNotes\x1b[0m");
		value.set("a");
		value.set("b");
		value.set("last");
		await next();
		expect(tty.frames()).toContain("\r\nlast\r\n");
		tty.input.write("sent\r");
		await next();
		expect(tty.frames()).toContain("\r\nsent\r\n");
	} finally {
		tty.input.write("\x03");
		await finished;
	}
	const count = render.mock.calls.length;
	value.set("after");
	await next();
	expect(render.mock.calls.length).toBe(count);
});

it("routes a sandbox picker through trusted actions and never accepts names it cannot resolve", async () => {
	for (const name of ["star", "stranger", 17, null]) {
		const tty = terminal();
		const seen: string[] = [];
		const done = launchTerminalExtension(
			{
				source:
					'return {title:"Item",lines:[String(load("size").columns)],status:"Ready",actions:load("view")===null?[]:[load("view")]}',
				read: async () => name,
				submit: async () => {
					throw Error("Unexpected submit");
				},
				actions: [
					{
						id: "star",
						label: "Pin item",
						run: async () => {
							seen.push("star");
						},
					},
				],
			},
			{ ...tty, intervalMs: 60_000 },
		);
		try {
			if (name === "star") {
				await vi.waitFor(() => expect(tty.frames()).toContain("Pin item"), { timeout: 5000 });
				tty.input.write("\r");
				await vi.waitFor(() => expect(seen).toEqual(["star"]));
			} else {
				await vi.waitFor(() => expect(tty.frames()).toContain("Invalid terminal action"), { timeout: 5000 });
				expect(seen).toEqual([]);
			}
		} finally {
			tty.input.write("\x03");
			await done;
		}
	}
});

it("shows the latest change after a slow extension render and releases its subscription", async () => {
	const tty = terminal();
	const started = Promise.withResolvers<void>();
	const resume = Promise.withResolvers<void>();
	const state = memoryState("first");
	const release = vi.fn();
	const done = launchTerminalExtension(
		{
			source: 'return {title:"Summary",status:"Ready",lines:[load("view")]}',
			async read() {
				const snapshot = state.getSnapshot();
				started.resolve();
				await resume.promise;
				return snapshot;
			},
			subscribe(refresh) {
				const off = state.subscribe(refresh);
				return () => {
					off();
					release();
				};
			},
			submit: idle.submit,
		},
		tty,
	);
	try {
		await started.promise;
		state.set("updated");
		resume.resolve();
		await vi.waitFor(() => expect(tty.frames()).toContain("updated"), { timeout: 4000 });
	} finally {
		resume.resolve();
		tty.input.write("\x03");
		await done;
	}
	expect(release).toHaveBeenCalledOnce();
});

it("renders a bound state with the default dimensions outside a running terminal", async () => {
	const state = memoryState("view");
	const render = vi.fn(() => ({ title: "Item", lines: [], status: "ok" }));
	await bindTerminal(state, render, idle.submit).read(new AbortController().signal);
	expect(render).toHaveBeenCalledWith("view", { columns: 80, rows: 24 });
});

it("rejects invalid palettes or extension entry points without taking control of the terminal", async () => {
	const io = terminal();
	const extension = { source: " ", read: async () => null, submit: idle.submit };
	await expect(launchTerminal(idle, { ...io, theme: { title: 256 } })).rejects.toThrow(/color/);
	await expect(launchTerminalExtension(extension)).rejects.toThrow(/source/);
	await launchTerminalExtension(extension, { signal: AbortSignal.abort() });
	const action = { id: "open", label: "Open", async run() {} };
	await expect(
		launchTerminalExtension({ ...extension, source: "return null", actions: [action, action] }, io),
	).rejects.toThrow(/action/);
	expect(io.frames()).toBe("");
});

it("cancels a picker without calling an extension action and reuses unchanged views", async () => {
	const io = terminal();
	const run = vi.fn(async () => {});
	const execute = vi.fn(async () => ({
		ok: true as const,
		value: { title: "Program", lines: [], status: "Ready", actions: ["log"] },
	}));
	const close = vi.fn(async () => {});
	const view = memoryState("Summary");
	const done = launchTerminalExtension(
		{
			Sandbox: class {
				execute = execute;
				close = close;
			},
			source: "return load('view')",
			read: async () => view.getSnapshot(),
			subscribe: (refresh) => view.subscribe(refresh),
			actions: [{ id: "log", label: "Show log", run }],
			submit: idle.submit,
		},
		io,
	);
	try {
		await next();
		expect(io.frames()).toContain("Show log");
		io.input.write("\x1b");
		await vi.waitFor(() => expect(io.frames()).toContain("Loading"), { timeout: 2000 });
		expect(run).not.toHaveBeenCalled();
		expect(execute).toHaveBeenCalledOnce();
		view.set("v".repeat(262144));
		await next();
		expect(io.frames()).toContain("Terminal view too large");
		expect(execute).toHaveBeenCalledOnce();
	} finally {
		io.input.write("\x03");
		await done;
	}
	expect(close).toHaveBeenCalledOnce();
});

it("forgets late read errors and reports failures without error objects", async () => {
	const io = terminal();
	const late = Promise.withResolvers<never>();
	const read = vi.fn(idle.read).mockReturnValueOnce(late.promise).mockRejectedValueOnce("offline");
	const done = launchTerminal({ read, submit: async () => Promise.reject("offline") }, io);
	try {
		io.output.emit("resize");
		late.reject(new Error("stale response"));
		await next();
		expect(io.frames()).toContain("Cannot refresh");
		expect(io.frames()).not.toContain("stale response");
		io.input.write("retry\r");
		await next();
		expect(io.frames()).toContain("Cannot send");
	} finally {
		io.input.write("\x03");
		await done;
	}
});
it("coalesces eager subscriptions with the initial render and a resize in the same turn", async () => {
	const io = terminal();
	const read = vi.fn(idle.read);
	const done = launchTerminal(
		{
			read,
			submit: idle.submit,
			subscribe(refresh) {
				refresh();
				return () => {};
			},
		},
		io,
	);
	try {
		await next();
		expect(read).toHaveBeenCalledOnce();
		expect(io.frames()).toContain("Here");
	} finally {
		io.input.write("\x03");
		await done;
	}
});

it("allows only the actions displayed by a sandbox view, even if registration inputs change", async () => {
	const first = { id: "show", label: "Show", hint: "View", run: vi.fn(async () => {}) };
	const hidden = { id: "hide", label: "Hide", run: vi.fn(async () => {}) };
	const app = await bindTerminalExtension({
		source: 'return { title: String(load("size").columns), status:"Ready", lines:[], actions:["show"] }',
		actions: [first, hidden],
		read: async () => null,
		submit: idle.submit,
	});
	try {
		first.id = "hide";
		const signal = new AbortController().signal;
		const { title, picker } = await app.read(signal);
		expect(title).toBe("80");
		if (!picker) throw Error("Missing picker");
		expect(picker.items.map((item) => item.id)).toEqual(["show"]);
		await expect(picker.choose("hide", signal)).rejects.toThrow(/Invalid terminal action/);
		expect(hidden.run).not.toHaveBeenCalled();
		await picker.choose("show", signal);
		expect(first.run).toHaveBeenCalledOnce();
	} finally {
		await app.close();
	}
});
it("erases a word with Ctrl+W and exits if a previously flowing input is destroyed", async () => {
	const tty = terminal();
	tty.input.resume();
	const submit = vi.fn(idle.submit);
	const done = launchTerminal({ ...idle, submit }, tty);
	try {
		tty.input.write("keep delete  \x17\r");
		await next();
		expect(submit).toHaveBeenCalledWith("keep", expect.any(AbortSignal));
	} finally {
		tty.input.destroy();
		await done;
	}
	expect(tty.input.isRaw).toBe(false);
});

it("recovers from an oversized Markdown result instead of ending the active terminal", async () => {
	const io = terminal();
	const state = memoryState("\n".repeat(8192));
	const cancel = new AbortController();
	const done = launchTerminalExtension(
		{
			source: 'return {title:"Notes", lines:[], content:[{kind:"markdown",source:load("view")}], status:"Online"}',
			read: async () => state.getSnapshot(),
			subscribe: (invalidate) => state.subscribe(invalidate),
			submit: idle.submit,
		},
		{ ...io, signal: cancel.signal },
	);
	try {
		await Promise.race([done, vi.waitFor(() => expect(io.frames()).toContain("too many lines"), { timeout: 4000 })]);
		state.set("**Ready**");
		await vi.waitFor(() => expect(io.frames()).toContain("Ready"), { timeout: 4000 });
	} finally {
		cancel.abort();
		await done;
	}
});

it.each([
	["export default () => 1", "Terminal extension failed"],
	['return { title:"A", lines:[], status:"", content:[{kind:"video"}] }', "Invalid terminal content"],
	['return { title:"A", lines:[], status:"", content:["x".repeat(262144)] }', "Invalid terminal screen"],
	["while (true) {}", "Terminal extension timed out"],
])("rejects unsupported, oversized or timed out renderers with the default sandbox (%s)", async (source, message) => {
	const io = terminal();
	await expect(
		launchTerminalExtension({ source, read: async () => null, submit: idle.submit }, { ...io, mode: "plain" }),
	).rejects.toThrow(message);
	expect(io.frames()).toBe("");
	expect(io.input.isRaw).toBe(false);
});

it("cancels an active default renderer and restores input when the view closes", async () => {
	const io = terminal();
	const controller = new AbortController();
	const started = Promise.withResolvers<void>();
	const detach = vi.fn();
	const done = launchTerminalExtension(
		{
			source: "while (true) {}",
			subscribe: () => detach,
			async read() {
				started.resolve();
				return null;
			},
			submit: idle.submit,
		},
		{ ...io, signal: controller.signal },
	);
	try {
		await Promise.race([started.promise, done]);
		await next();
	} finally {
		controller.abort();
		await done;
	}
	expect(io.input.isRaw).toBe(false);
	expect(detach).toHaveBeenCalledOnce();
	expect(io.frames()).not.toContain("failed");
});

it("explains how to install the optional terminal renderer before reading any extension data", async () => {
	const read = vi.fn(async () => null);
	vi.doMock("@tome/codemode", () => {
		throw new Error("Module unavailable");
	});
	try {
		await expect(bindTerminalExtension({ source: "return {}", read, submit: idle.submit })).rejects.toThrow(
			"Install @tome/codemode or supply Sandbox",
		);
		expect(read).not.toHaveBeenCalled();
	} finally {
		vi.doUnmock("@tome/codemode");
	}
});
