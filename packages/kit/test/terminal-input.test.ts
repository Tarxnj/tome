import { setImmediate as next, setTimeout as wait } from "node:timers/promises";
import { expect, it, vi } from "vitest";
import { launchTerminal, parseTerminalKey, type TerminalKey, type TerminalScreen } from "@tome/kit/terminal";
import { terminal } from "./fixtures/terminal.ts";

const screen = { title: "Work", lines: [], status: "Ready" };
const read = async () => screen;

it("decodes press, repeat and release, text composition, alternate layouts and function keys", () => {
	expect(parseTerminalKey("\x1b[97:65:113;2:2;65u")).toMatchObject({
		name: "a",
		phase: "repeat",
		shift: true,
		ctrl: false,
		shifted: 65,
		base: 113,
		text: "A",
	});
	expect(parseTerminalKey("\x1b[233::101;5:3u")).toMatchObject({ name: "é", base: 101, phase: "release", ctrl: true });
	expect(parseTerminalKey("\x1b[0;;101:769u")?.text).toBe("e\u0301");
	expect(parseTerminalKey("\x1b[128512u")?.text).toBe("😀");
	expect(parseTerminalKey("\x1b[99;256:1u")).toMatchObject({
		ctrl: true,
		shift: true,
		alt: true,
		super: true,
		hyper: true,
		meta: true,
		numLock: true,
		capsLock: true,
	});
	expect(parseTerminalKey("\x1b[1;2:3D")).toMatchObject({ name: "left", shift: true, phase: "release" });
	expect(parseTerminalKey("\x1b[3;1:2~")).toMatchObject({ name: "delete", phase: "repeat" });
	expect(parseTerminalKey("\x1b[13u")?.name).toBe("enter");
	expect(parseTerminalKey("\x1b[57414u")?.name).toBe("enter");
	expect(parseTerminalKey("\x1b[57376u")?.name).toBe("f13");
	expect(parseTerminalKey("\x1b[1;5P")?.name).toBe("f1");
	expect(parseTerminalKey("\x1b[23;7~")?.name).toBe("f11");
	expect(parseTerminalKey("\x1b[57441u")?.text).toBeUndefined();
});

it("rejects invalid and oversized keyboard reports without turning a mouse or paste marker into a key", () => {
	for (const seq of [
		"hello",
		"27u",
		"a\x1b[13u",
		"\x1b[13u!",
		"\x1b[1;0u",
		"\x1b[11;257u",
		"\x1b[0u",
		"\x1b[0;:3;32u",
		"\x1b[200~",
		"\x1b[201~",
		"\x1b[<0;1;1M",
		"\x1b[1114112u",
		"\x1b[55296u",
		"\x1b[120:55296u",
		"\x1b[98;1:4u",
		"\x1b[98;;27u",
		"\x1b[97;;13:65u",
		"\x1b[13;1:1;1114112u",
		`\x1b[97;;${"1:".repeat(900)}65u`,
	])
		expect(parseTerminalKey(seq), seq).toBeUndefined();
});

it("delivers opted-in events in stream order and never submits on repeat, release or bracketed paste", async () => {
	const io = terminal(),
		sent: string[] = [],
		keys: TerminalKey[] = [];
	const done = launchTerminal(
		{
			read,
			async submit(line) {
				sent.push(line);
			},
			onKey(event) {
				keys.push(event);
				return event.name === "x";
			},
		},
		{ ...io, keyboard: "kitty", mouse: true },
	);
	try {
		await next();
		expect(io.frames()).toContain("\x1b[>31u");
		io.input.write("a\x1b[98;1;98u\x1b[98;");
		io.input.write("1:2;98u\x1b[98;1:3u\x1b[120;1;120u\x1b[1;2D");
		io.input.write("\x1b[0;;233u\x1b[13;1:3u\x1b[13;1:2u\x1b[<0;9;1M");
		await next();
		expect(sent).toEqual([]);
		expect(keys.filter((key) => key.name === "b").map((key) => key.phase)).toEqual(["press", "repeat", "release"]);
		io.input.write("\x1b[13u");
		await next();
		expect(sent).toEqual(["abé"]);
		const count = keys.length;
		io.input.write("\x1b[200~paste\x1b[13u\x1b[99;5u\x1b[201~");
		await next();
		expect(keys).toHaveLength(count);
		expect(sent).toHaveLength(1);
		io.input.write("\x1b[99;5:3u\x1b[13u");
		await next();
		expect(sent.at(-1)).toBe("paste");
	} finally {
		io.input.write("\x03");
		await done;
	}
	expect(io.frames().endsWith("\x1b[<u\x1b[?2004l\x1b[?1049l")).toBe(true);
	expect(io.input.isRaw).toBe(false);
});

it("discards broken reports, keeps partial UTF-8 characters intact and restores terminal modes on cancellation", async () => {
	const io = terminal(),
		stop = new AbortController();
	const sent: string[] = [];
	const done = launchTerminal(
		{
			read,
			async submit(line) {
				sent.push(line);
			},
		},
		{ ...io, keyboard: "kitty", signal: stop.signal },
	);
	try {
		const bytes = Buffer.from("資料");
		io.input.write(bytes.subarray(0, 4));
		io.input.write(bytes.subarray(4));
		io.input.write("\x1b[99;5:5u\x1b[98;3:");
		await wait(100);
		io.input.write("A\r");
		await next();
		expect(sent).toEqual(["資料A"]);
	} finally {
		stop.abort();
		await done;
	}
	expect(io.frames()).toContain("\x1b[<u");
});

it("discards late completions after edits, even if the same draft returns", async () => {
	const io = terminal(),
		sent: string[] = [],
		holds: AbortSignal[] = [];
	const slow = Promise.withResolvers<readonly string[]>();
	const done = launchTerminal(
		{
			read,
			async submit(value) {
				sent.push(value);
			},
			completions(prefix, signal) {
				holds.push(signal);
				expect(prefix).toBe("/a");
				return holds.length === 1 ? slow.promise : ["/active", "/activate"];
			},
		},
		io,
	);
	try {
		await next();
		io.input.write("/a\t");
		await next();
		io.input.write("x\x7f");
		expect(holds[0]?.aborted).toBe(true);
		slow.resolve(["/aborted"]);
		await next();
		io.input.write("\t");
		await next();
		expect(io.frames()).toContain("/active  /activate");
		expect(io.frames()).not.toContain("/aborted");
		io.input.write("e\r");
		await next();
		expect(sent).toEqual(["/active"]);
	} finally {
		io.input.write("\x03");
		await done;
	}
});

it("keeps completion errors off the wire and cancels a pending choice when a dialog takes focus", async () => {
	const io = terminal();
	let displayed: TerminalScreen = screen;
	const submit = vi.fn(async () => {});
	let attempt = 0;
	let refresh: () => void = () => {};
	let active: AbortSignal | undefined;
	const done = launchTerminal(
		{
			read: async () => displayed,
			submit,
			subscribe(update) {
				refresh = update;
				return () => {};
			},
			async completions(_input, signal) {
				if (++attempt === 1) throw new Error("List unavailable");
				active = signal;
				await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
				return ["/obsolete"];
			},
		},
		io,
	);
	try {
		await next();
		io.input.write("/o\t");
		await next();
		expect(io.frames()).toContain("List unavailable");
		io.input.write("\t");
		await next();
		displayed = { ...screen, overlay: { id: "approve", screen } };
		refresh();
		await next();
		expect(active?.aborted).toBe(true);
		expect(io.frames()).not.toContain("/obsolete");
		expect(submit).not.toHaveBeenCalled();
	} finally {
		io.input.write("\x03");
		await done;
	}
});

it("keeps Shift+Enter in a multiline draft and discards a split oversized key report", async () => {
	const io = terminal(),
		sent: string[] = [];
	const done = launchTerminal(
		{
			multiline: true,
			read,
			async submit(line) {
				sent.push(line);
			},
		},
		{ ...io, keyboard: "kitty" },
	);
	try {
		await next();
		io.input.write("first\x1b[13;2u");
		await next();
		io.input.write(`\x1b[97;;${"65:".repeat(400)}`);
		io.input.write("66:67uend\x1b[13u");
		await next();
		expect(sent).toEqual(["first\nend"]);
	} finally {
		io.input.write("\x03");
		await done;
	}
});

it("uses synchronous completion results before the next key in the same input chunk", async () => {
	const io = terminal();
	const submit = vi.fn(async (_value: string) => {});
	const done = launchTerminal({ read, submit, completions: () => ["/help"] }, io);
	try {
		await next();
		io.input.write("/h\t\r");
		await next();
		expect(submit).toHaveBeenCalledWith("/help", expect.any(AbortSignal));
	} finally {
		io.input.write("\x03");
		await done;
	}
});

it("closes and restores keyboard modes when a custom key handler fails", async () => {
	const io = terminal();
	const failure = new Error("shortcut failed");
	const done = launchTerminal(
		{
			read,
			async submit() {
				throw new Error("Unexpected submission");
			},
			onKey() {
				throw failure;
			},
		},
		{ ...io, keyboard: "kitty" },
	);
	const result = expect(done).rejects.toBe(failure);
	await next();
	io.input.write("\x1b[97u");
	await result;
	expect(io.input.isRaw).toBe(false);
	expect(io.frames().endsWith("\x1b[<u\x1b[?2004l\x1b[?1049l")).toBe(true);
});

it("uses the reported layout before fallback case and ignores inapplicable navigation keys", () => {
	expect(parseTerminalKey("\x1b[49:33;2u")?.text).toBe("!");
	expect(parseTerminalKey("\x1b[97;2u")?.text).toBe("A");
	expect(parseTerminalKey("\x1b[97;65u")?.text).toBe("A");
	expect(parseTerminalKey("\x1b[97;66u")?.text).toBe("a");
	expect(parseTerminalKey("\x1b[7;2A")).toBeUndefined();
});

it.each(["99", "100"])(
	"stops on enhanced Ctrl + %s and keeps interrupted reports and shortcuts out of the draft",
	async (code) => {
		const io = terminal();
		const sent: string[] = [];
		const stop = new AbortController();
		const done = launchTerminal(
			{
				read,
				async submit(line) {
					sent.push(line);
				},
			},
			{ ...io, signal: stop.signal, keyboard: "kitty" },
		);
		try {
			await next();
			io.input.write("\x1b");
			io.input.write("[");
			io.input.write("12;3\x1b[97u");
			io.input.write("\x1b[<0;5;6M\x1b[98;3u\x1b[98;17u\x1b[98;33u\x1b[98;9u");
			io.input.write("\x1b[13u");
			await next();
			expect(sent).toEqual(["a"]);
			io.input.write(`\x1b[${code};5u`);
			await next();
			expect(io.input.isRaw).toBe(false);
		} finally {
			stop.abort();
			await done;
		}
	},
);

it("ignores empty completion and suppresses late errors after editing", async () => {
	const io = terminal();
	const late = Promise.withResolvers<string[]>();
	const completed = vi
		.fn()
		.mockRejectedValueOnce("Cancelled")
		.mockImplementationOnce(() => late.promise);
	const done = launchTerminal({ read, async submit() {}, completions: completed }, io);
	try {
		await next();
		io.input.write("\t");
		expect(completed).not.toHaveBeenCalled();
		io.input.write("/x\t");
		await next();
		expect(io.frames()).toContain("Cannot complete.");
		io.input.write("\tmore");
		late.reject(new Error("outdated"));
		await next();
		expect(io.frames()).not.toContain("outdated");
		expect(completed).toHaveBeenCalledTimes(2);
	} finally {
		io.input.write("\x03");
		await done;
	}
});

it.each([
	["escape", "\x1b", "\x03"],
	["partial arrow", "\x1b[", "\x04"],
	["partial mouse report", "\x1b[<0;2;", "\x03"],
	["partial key report", "\x1b[123;", "\x04"],
])("honors a stop key after %s without treating pasted bytes as an interrupt", async (_, prefix, interrupt) => {
	const io = terminal();
	const stop = new AbortController();
	const submit = vi.fn(async () => {});
	const done = launchTerminal({ read, submit }, { ...io, signal: stop.signal, mouse: true, keyboard: "kitty" });
	try {
		await next();
		io.input.write(`\x1b[200~${prefix}${interrupt}\x1b[201~`);
		await next();
		expect(io.input.isRaw).toBe(true);
		io.input.write(prefix);
		io.input.write(interrupt);
		await next();
		expect(io.input.isRaw).toBe(false);
		expect(submit).not.toHaveBeenCalled();
	} finally {
		stop.abort();
		await done;
	}
});

it("closes incomplete mouse reports and accepts a normal escape after a split key", async () => {
	for (const suffix of ["\x1b[<3;2", "\x1b"]) {
		const io = terminal();
		const submit = vi.fn(async () => {});
		const done = launchTerminal({ read, submit }, { ...io, keyboard: "kitty", mouse: true });
		io.input.write("\x1b[<20;;4M\x1b");
		await wait(65);
		io.input.end(suffix);
		await done;
		expect(submit).not.toHaveBeenCalled();
		expect(io.input.isRaw).toBe(false);
	}
});
