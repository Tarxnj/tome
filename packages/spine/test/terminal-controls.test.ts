import { PassThrough } from "node:stream";
import { setImmediate as tick } from "node:timers/promises";
import { expect, it } from "vitest";
import {
	terminalWidth,
	terminalConfirm,
	clipTerminal,
	wrapTerminal,
	terminalBox,
	terminalColumns,
	terminalProgress,
	terminalStack,
	terminalTable,
	terminalTabs,
	terminalText,
	launchTerminal,
	renderTerminal,
	type TerminalApplication,
} from "@tome/spine/terminal";
it("measures display cells instead of splitting wide glyphs and joined emoji", () => {
	expect(terminalWidth("e\u0301 家👍🏽👩‍💻")).toBe(8);
	expect(terminalWidth("©️🇨🇦1️⃣")).toBe(6);
	expect(terminalWidth("ab\u001b[31mcd\u001b[0m")).toBe(4);
	expect(clipTerminal("頁面標題", 5)).toBe("頁面");
	expect(wrapTerminal("a家👩‍💻b\n\ntail", 3)).toEqual(["a家", "👩‍💻b", "", "tai", "l"]);
	expect(wrapTerminal("🌙a", 1)).toEqual(["…", "a"]);
	expect(
		renderTerminal({ title: "頁面", lines: ["👩‍💻ab", "e\u0301🥇"], status: "ok" }, { columns: 4, rows: 6 }),
	).toEqual(["頁", "👩‍💻a", "b", "e\u0301🥇", "ok"]);
});
it("composes panels, navigation, progress and aligned tables and stacks panels on narrow screens", () => {
	const table = terminalTable(
		[{ title: "Task" }, { title: "Count", align: "right" }],
		[
			["描画", 12],
			["Review", 3],
		],
	);
	const progress = terminalProgress(0.4);
	const panel = terminalBox("Work", terminalStack(terminalTabs(["Today", "Later"], 1), table, progress));
	const board = terminalColumns([panel, terminalBox("Details", terminalText("Line one\nLine two"))], { minWidth: 22 });
	const large = board(70);
	expect(large[0]).toMatch(/Work.*Details/);
	expect(large.join("\n")).toContain("40%");
	expect(large.join("\n")).toContain("[Later]");
	const small = board(26);
	expect(small.length).toBeGreaterThan(large.length);
	expect(small.at(-4)).toContain("Details");
	expect(terminalWidth(table(24)[0] ?? "")).toBe(24);
	expect(table(24)[2]).toMatch(/描画 +12$/);
	expect(table(24)[3]).toMatch(/Review +3$/);
	for (const cols of [1, 2, 3, 4, 5, 7, 12, 18, 23, 25, 48, 121]) {
		for (const row of board(cols)) expect(terminalWidth(row)).toBeLessThanOrEqual(cols);
	}
	expect(terminalText("A", { align: "center" })(5)).toEqual(["  A  "]);
	expect(terminalText("A", { align: "right" })(5)).toEqual(["    A"]);
	expect(terminalText("abcd", { wrap: false })(2)).toEqual(["ab"]);
	expect(() => terminalTable([{ title: "id" }], [[0, 1]])).toThrow(/columns/);
	expect(() => terminalProgress(Number.NaN)).toThrow(/progress/i);
});
function tty() {
	const input = Object.assign(new PassThrough(), {
		isTTY: true,
		isRaw: false,
		setRawMode(value: boolean) {
			this.isRaw = value;
		},
	});
	const output = Object.assign(new PassThrough(), { isTTY: true, rows: 9, columns: 40 });
	let frames = "";
	output.on("data", (chunk) => {
		frames += chunk.toString();
	});
	return { input, output, frames: () => frames };
}
it("filters picker options by keyboard, keeps focus on stable IDs and cancels without sending the filter", async () => {
	const io = tty();
	const chosen: Array<string | null> = [];
	const lines: string[] = [];
	const items = [
		{ id: "1", label: "Café" },
		{ id: "2", label: "North" },
		{ id: "3", label: "Northern lights", hint: "Running" },
	];
	const app: TerminalApplication = {
		async read() {
			return {
				title: "Open",
				lines: [],
				status: "Select a project",
				picker: {
					items,
					empty: "Nothing found",
					choose: async (id) => {
						chosen.push(id);
					},
				},
			};
		},
		async submit(text) {
			lines.push(text);
		},
	};
	const done = launchTerminal(app, io);
	try {
		await tick();
		io.input.write("No\x1b[B");
		expect(io.frames()).toContain("› Northern lights");
		io.input.write("\r");
		await tick();
		expect(chosen).toEqual(["3"]);
		io.input.write("unmatched\r");
		expect(io.frames()).toContain("Nothing found");
		expect(lines).toEqual([]);
		io.input.write("\x15\x1b[A\r");
		await tick();
		expect(chosen.at(-1)).toBe("1");
		io.input.write("\x1b");
		await new Promise((resolve) => setTimeout(resolve, 560));
		expect(chosen.at(-1)).toBeNull();
		io.input.write("/back\r");
		await tick();
		expect(lines).toEqual(["/back"]);
	} finally {
		io.input.write("\x03");
		await done;
	}
});
it("edits a grapheme at a time and keeps a wide character cursor in the prompt row", async () => {
	const io = tty();
	const sent: string[] = [];
	const done = launchTerminal(
		{
			async read() {
				return { title: "t", lines: [], status: "s" };
			},
			async submit(line) {
				sent.push(line);
			},
		},
		io,
	);
	try {
		await tick();
		io.input.write("家");
		expect(io.frames().endsWith("\r\x1b[4C")).toBe(true);
		io.input.write("👩‍💻e\u0301\x7f\x7f!\r");
		await tick();
		expect(sent).toEqual(["家!"]);
	} finally {
		io.input.write("\x03");
		await done;
	}
});

it("keeps confirmation on Cancel until an explicit selection, including after a paste", async () => {
	const io = tty();
	const decisions: boolean[] = [];
	const confirm = terminalConfirm({
		title: "Remove",
		message: "Remove draft?",
		cancel: "Keep",
		confirm: "Remove",
		choose: async (accepted) => {
			decisions.push(accepted);
		},
	});
	const done = launchTerminal({ read: async () => confirm, submit: async () => {} }, io);
	try {
		await tick();
		io.input.write("\x1b[200~Remove\x1b[201~\r");
		await tick();
		expect(decisions).toEqual([false]);
		io.input.write("\x1b[B\r");
		await tick();
		expect(decisions).toEqual([false, true]);
		io.input.write("\x1b");
		await new Promise((resolve) => setTimeout(resolve, 550));
		expect(decisions).toEqual([false, true, false]);
	} finally {
		io.input.write("\x03");
		await done;
	}
});

it("rejects an oversized paste as a whole and lets the user recover the original text", async () => {
	const io = tty();
	const sent: string[] = [];
	const done = launchTerminal(
		{
			read: async () => ({ title: "", lines: [], status: "Ready" }),
			submit: async (line) => {
				sent.push(line);
			},
		},
		io,
	);
	try {
		await tick();
		io.input.write(`draft\x1b[200~${"x".repeat(32001)}\x1b[201~\r`);
		await tick();
		expect(sent.length).toBe(0);
		expect(io.frames()).toContain("Input too long");
		io.input.write("!\r");
		await tick();
		expect(sent).toEqual(["draft!"]);
	} finally {
		io.input.write("\x03");
		await done;
	}
});
it("discards a pending layout on resize and keeps data columns readable beside a long title", async () => {
	const io = tty();
	const block = terminalTable(
		[{ title: "Chat" }, { title: "Status" }, { title: "Queue", align: "right" }],
		[["Long title".repeat(8), "Approval", 12345]],
	);
	expect(block(31)[2]).toMatch(/Approval +12345$/);
	const slow = Promise.withResolvers<void>();
	const sizes: number[] = [];
	const done = launchTerminal(
		{
			async read(_, size) {
				const width = size?.columns ?? 0;
				sizes.push(width);
				if (sizes.length === 1) await slow.promise;
				return { title: `Window ${width}`, lines: block(width - 1), status: "Ready" };
			},
			submit: async () => {},
		},
		io,
	);
	try {
		await tick();
		io.output.columns = 70;
		io.output.emit("resize");
		slow.resolve();
		await tick();
		expect(sizes).toEqual([40, 70]);
		expect(io.frames()).not.toContain("Window 40");
		expect(io.frames()).toContain("Window 70");
	} finally {
		slow.resolve();
		io.input.write("\x03");
		await done;
	}
});

it("bounds output even for hidden components, empty datasets and nonstandard input", () => {
	expect(terminalColumns([])(20)).toEqual([]);
	expect(wrapTerminal("test", 0)).toEqual([]);
	expect(terminalTable([{ title: "id" }], [])(0)).toEqual([]);
	expect(terminalWidth("\u0301")).toEqual(0);
	expect(() => terminalBox("X", terminalText("text"))(-1)).toThrow("dimension");
	const picker = {
		items: Array.from({ length: 10 }, (_, i) => ({ id: String(i), label: `File ${i}` })),
		choose: async () => {},
		empty: "none",
	};
	const screen = { title: "Title", lines: [], status: "Choose", picker };
	expect(renderTerminal(screen, { columns: 12, rows: 5 }, 0, { filter: "", focus: "8" })).toEqual([
		"Title",
		"  File 7",
		"› File 8",
		"Choose",
	]);
});
it("scrolls down on the first Page Down after repeated Page Up at the top", async () => {
	const io = tty();
	io.output.columns = 80;
	io.output.rows = 6;
	const lines = ["first", "second", "third", "fourth"];
	const done = launchTerminal(
		{ read: async () => ({ title: "Chat", lines, status: "Ready" }), submit: async () => {} },
		io,
	);
	const body = () => io.frames().split("\r\n").slice(-5, -2);
	try {
		await tick();
		expect(body()).toEqual(["second", "third", "fourth"]);
		io.input.write("\x1b[5~\x1b[5~");
		expect(body()).toEqual(["first", "second", "third"]);
		io.input.write("\x1b[6~");
		expect(body()).toEqual(["second", "third", "fourth"]);
	} finally {
		io.input.write("\x03");
		await done;
	}
});

it("bounds scrollback by wrapped rows after a resize", async () => {
	const io = tty();
	io.output.columns = 4;
	io.output.rows = 6;
	const lines = ["a家👩‍💻b", "e\u0301🥇z", "last", "end"];
	const done = launchTerminal({ read: async () => ({ title: "t", lines, status: "s" }), submit: async () => {} }, io);
	const body = () => io.frames().split("\r\n").slice(-5, -2);
	try {
		await tick();
		expect(body()).toEqual(["las", "t", "end"]);
		io.input.write("\x1b[5~\x1b[5~");
		expect(body()).toEqual(["a家", "👩‍💻b", "e\u0301🥇"]);
		io.output.columns = 80;
		io.output.emit("resize");
		await tick();
		expect(body()).toEqual(lines.slice(0, 3));
		io.input.write("\x1b[6~");
		expect(body()).toEqual(lines.slice(1));
	} finally {
		io.input.write("\x03");
		await done;
	}
});
