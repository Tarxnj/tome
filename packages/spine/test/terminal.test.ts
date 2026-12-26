import { PassThrough } from "node:stream";
import { setImmediate as next } from "node:timers/promises";
import { CodemodeSandbox } from "@tome/codemode";
import { launchTerminal, launchTerminalExtension, renderTerminal } from "@tome/spine/terminal";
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

function terminal() {
	const input = Object.assign(new PassThrough(), {
		isTTY: true,
		isRaw: false,
		setRawMode(raw: boolean) {
			this.isRaw = raw;
		},
	});
	const output = Object.assign(new PassThrough(), { isTTY: true, rows: 9, columns: 45 });
	let frames = "";
	output.on("data", (d) => {
		frames += d.toString();
	});
	return { input, output, frames: () => frames };
}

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
it("runs only layout code in an isolated VM and submits input through the trusted client", async () => {
	const tty = terminal();
	const controller = new AbortController();
	const requests: string[] = [];
	const finished = launchTerminalExtension(
		{
			Sandbox: CodemodeSandbox,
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
	for (const source of ["return {lines:[2]}", "while (true) {}"]) {
		const tty = terminal();
		const controller = new AbortController();
		const finished = launchTerminalExtension(
			{ Sandbox: CodemodeSandbox, source, read: async () => null, submit: idle.submit },
			{ ...tty, signal: controller.signal, intervalMs: 60000 },
		);
		try {
			await vi.waitFor(() => expect(tty.frames()).toMatch(/Invalid terminal screen|Terminal extension failed/), {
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
