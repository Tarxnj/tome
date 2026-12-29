import { terminal as tty } from "./fixtures/terminal.ts";
import { setImmediate as tick } from "node:timers/promises";
import { expect, it } from "vitest";
import {
	TerminalEditor,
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
} from "@tome/kit/terminal";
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

it("completes a prefix without splitting graphemes, replacing a selection or losing undo history", () => {
	const editor = new TerminalEditor({ multiline: true, limit: 24 });
	const values = ["/deploy", "/deployment", "/deploy", "/do\x1b[2J", "/do\nother", "/do".repeat(10)];
	expect(editor.complete(values)).toEqual([]);
	editor.insert("/d");
	expect(editor.complete(values)).toEqual(["/deploy", "/deployment"]);
	expect(editor.text).toBe("/deploy");
	editor.undo();
	expect(editor.text).toBe("/d");
	editor.move("left", true);
	expect(editor.complete(values)).toEqual([]);
	expect(editor.selectedText).toBe("d");
	editor.move("left");
	expect(editor.complete(values)).toEqual([]);
	expect(editor.text).toBe("/d");
	editor.reset();
	editor.insert("/");
	editor.complete(["/👩‍💻", "/👩‍🚀"]);
	expect(editor.text).toBe("/");
	editor.complete(["/👩‍💻"]);
	expect(editor.text).toBe("/👩‍💻");
});

it("shows matching completions on Tab and waits for Enter before submitting", async () => {
	const io = tty();
	const sent: string[] = [];
	const done = launchTerminal(
		{
			completions: ["/open ", "/other", "/stop"],
			read: async () => ({ title: "Workspace", lines: [], status: "Ready" }),
			async submit(line) {
				sent.push(line);
			},
		},
		io,
	);
	try {
		await tick();
		io.input.write("/o\t");
		await tick();
		expect(io.frames()).toContain("/open  /other");
		io.input.write("p\t");
		await tick();
		expect(io.frames()).toContain("› /open ");
		expect(sent).toEqual([]);
		io.input.write("家\r");
		await tick();
		expect(sent).toEqual(["/open 家"]);
	} finally {
		io.input.write("\x03");
		await done;
	}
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
	const done = launchTerminal(app, { ...io, mouse: true });
	try {
		await tick();
		io.input.write("No\x1b[B");
		expect(io.frames()).toContain("› Northern lights");
		io.input.write("\r");
		await tick();
		expect(chosen).toEqual(["3"]);
		io.input.write("unmatched\x1b[<65;2;3M\r");
		expect(io.frames()).toContain("Nothing found");
		expect(chosen).toEqual(["3"]);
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

it("positions a multiline caret by display cells and edits a joined emoji without splitting it", () => {
	const editor = new TerminalEditor({ multiline: true });
	editor.insert("ab家\n👩‍💻☀\nend");
	editor.move("up");
	expect(editor.render(14, 2)).toEqual({ lines: ["ab家", "👩‍💻☀"], row: 1, column: 3 });
	editor.backspace();
	expect(editor.text).toBe("ab家\n👩‍💻\nend");
	editor.move("home");
	editor.delete();
	expect(editor.text).toBe("ab家\n\nend");
	editor.undo();
	editor.undo();
	expect(editor.text).toBe("ab家\n👩‍💻☀\nend");
	editor.redo();
	expect(editor.text).toBe("ab家\n👩‍💻\nend");
	expect(editor.render(10, 3).column).toBe(0);
	editor.move("end");
	editor.move("up");
	editor.insert("!");
	expect(editor.text).toBe("ab!家\n👩‍💻\nend");
	editor.move("left");
	editor.move("down");
	editor.move("down");
	expect(editor.render(2, 1)).toEqual({ lines: ["en"], row: 0, column: 2 });
	editor.move("end");
	expect(editor.render(2, 1)).toMatchObject({ lines: ["nd"], column: 2 });
	editor.reset();
	editor.undo();
	expect(editor.text).toBe("");
});
it("bounds the editor and sanitizes controls, without dropping the draft on overflow", () => {
	const editor = new TerminalEditor({ limit: 9 });
	editor.insert("one\ntwo");
	expect(editor.text).toBe("one two");
	editor.insert("extra");
	expect(editor.overflow).toBe(true);
	expect(editor.text).toBe("one two");
	editor.eraseWord();
	expect(editor.text).toBe("one ");
	expect(editor.overflow).toBe(false);
	editor.insert("\x1b[2J");
	expect(editor.text).toBe("one ");
	editor.clear();
	editor.undo();
	expect(editor.text).toBe("one ");
	expect(() => new TerminalEditor({ limit: 0 })).toThrow();
	expect(() => editor.render(-1, 2)).toThrow();
});
it("uses Ctrl+O for a line break and keeps pasted lines until a deliberate submit", async () => {
	const io = tty();
	const sent: string[] = [];
	const done = launchTerminal(
		{
			multiline: true,
			async read() {
				return { title: "compose", lines: ["first"], status: "ready" };
			},
			async submit(value) {
				sent.push(value);
			},
		},
		io,
	);
	try {
		await tick();
		io.input.write("one\x0ftwo\x1b[200~\nthird\x1b[201~");
		await tick();
		expect(sent).toEqual([]);
		expect(io.frames()).toContain("› one\r\n  two\r\n  third");
		io.input.write("\x1b[A!\r");
		await tick();
		expect(sent).toEqual(["one\ntwo!\nthird"]);
		io.input.write("\x1a\r");
		await tick();
		expect(sent).toHaveLength(1);
	} finally {
		io.input.write("\x03");
		await done;
	}
});

it("keeps the last 48 undo steps and leaves the cursor in bounds on a single row", () => {
	const edit = new TerminalEditor();
	for (let n = 0; n < 51; n++) edit.insert("x");
	for (let n = 0; n < 51; n++) edit.undo();
	expect(edit.text).toBe("xxx");
	edit.move("up");
	edit.move("down");
	edit.insert(" one two  ");
	edit.eraseWord();
	expect(edit.text).toBe("xxx one ");
});

it("keeps regional indicator pairs together when the first flag changes", () => {
	const edit = new TerminalEditor();
	edit.insert("🇨🇦🇮🇳🇺🇸");
	edit.move("home");
	edit.insert("🇦");
	edit.move("right");
	edit.backspace();
	expect(edit.text).toBe("🇦🇨🇳🇺🇸");
	edit.undo();
	edit.redo();
	expect(edit.render(30, 1)).toMatchObject({ column: 2 });
});

it("shows missing table values and rejects incomplete rows", () => {
	const column = [{ title: "state" }];
	expect(terminalTable(column, [[null]])(4)).toEqual(["stat", "────", "–   "]);
	expect(() => terminalTable(column, [Array<string>(1)])(6)).toThrow();
});

it("ignores all of a paste begun while a submission is in flight", async () => {
	const io = tty(),
		gate = Promise.withResolvers<void>();
	const seen: string[] = [];
	const done = launchTerminal(
		{
			read: async () => ({ title: "Draft", lines: [], status: "Ready" }),
			async submit(value) {
				seen.push(value);
				await gate.promise;
			},
		},
		io,
	);
	try {
		await tick();
		io.input.write("first\rz\x1b[200~paste A");
		await tick();
		gate.resolve();
		await tick();
		io.input.write("paste B\x1b[201~next\r");
		await tick();
		expect(seen).toEqual(["first", "next"]);
	} finally {
		gate.resolve();
		io.input.write("\x03");
		await done;
	}
});

it("does not confirm an invisible option in a short terminal and follows keyboard page selection", async () => {
	const io = tty(),
		chosen: (string | null)[] = [];
	const screen = {
		title: "Delete",
		lines: [],
		status: "Select",
		picker: {
			items: Array.from({ length: 12 }, (_, i) => ({ id: String(i), label: `Choice ${i}` })),
			empty: "none",
			async choose(id: string | null) {
				chosen.push(id);
			},
		},
	};
	io.output.rows = 3;
	const done = launchTerminal({ read: async () => screen, async submit() {} }, io);
	try {
		await tick();
		io.input.write("\x1b[B\r");
		await tick();
		expect(chosen).toEqual([]);
		io.output.rows = 9;
		io.output.emit("resize");
		await tick();
		io.input.write("no match\x1b[6~\r");
		await tick();
		expect(chosen).toEqual([]);
		io.input.write("\x15\x1b[6~\x1b[6~\x1b[5~\r");
		await tick();
		expect(chosen).toEqual(["5"]);
	} finally {
		io.input.write("\x03");
		await done;
	}
});

it("handles a tiny tty, excess paste markers, undo and redo without losing the draft", async () => {
	const io = tty();
	io.output.columns = 2;
	io.output.rows = 1;
	const sent: string[] = [];
	const done = launchTerminal(
		{
			read: async () => ({ title: "T", lines: [], status: "Idle" }),
			async submit(value) {
				sent.push(value);
			},
		},
		io,
	);
	try {
		await tick();
		expect(io.frames()).not.toContain("› ");
		io.input.write("\x1b[6~\x1b[5~a\x1b[201~");
		io.output.rows = 2;
		io.output.emit("resize");
		await tick();
		expect(io.frames()).toContain("I\r\n");
		io.input.write("bc\x1a\x19\x02\r");
		await tick();
		expect(sent).toEqual(["abc"]);
	} finally {
		io.input.write("\x03");
		await done;
	}
});

it("requires the whole confirmation before accepting keyboard or mouse input after a resize", async () => {
	const io = tty();
	const decisions: boolean[] = [];
	const commands: string[] = [];
	const prompt = terminalConfirm({
		title: "Task",
		message: "Stop build 17?\nUnsaved work will be lost.",
		confirm: "Stop build",
		cancel: "Keep working",
		async choose(accepted) {
			decisions.push(accepted);
		},
	});
	const done = launchTerminal(
		{
			read: async () => prompt,
			completions: ["/other"],
			async submit(line) {
				commands.push(line);
			},
		},
		{ ...io, mouse: true },
	);
	try {
		await tick();
		io.input.write("\x1b[B");
		io.output.rows = 6;
		io.output.emit("resize");
		await tick();
		io.input.write("\r");
		await tick();
		io.input.write("\x1b[<0;4;4M");
		await tick();
		expect(decisions).toEqual([]);
		expect(io.frames().split("\x1b[2J").at(-1)).toContain("Resize");
		io.output.rows = 9;
		io.output.emit("resize");
		await tick();
		expect(io.frames().split("\x1b[2J").at(-1)).toContain("› Keep working");
		io.input.write("/o\t");
		await tick();
		expect(io.frames()).not.toContain("› /other");
		io.input.write("\x15/other\r");
		await tick();
		expect(commands).toEqual([]);
		expect(decisions).toEqual([]);
		io.input.write("\x15\x1b[B\r");
		await tick();
		expect(decisions).toEqual([true]);
	} finally {
		io.input.write("\x03");
		await done;
	}
});

it("resets an affirmative choice when a different confirmation replaces it", async () => {
	const io = tty();
	let invalidate = () => {};
	let id = "first";
	const decisions: string[] = [];
	const done = launchTerminal(
		{
			subscribe(listener) {
				invalidate = listener;
				return () => {};
			},
			read: async () =>
				terminalConfirm({
					title: "Request",
					message: id,
					confirm: "Continue",
					cancel: "Cancel",
					async choose(accepted) {
						decisions.push(accepted ? id : "cancelled");
					},
				}),
			submit: async () => {},
		},
		io,
	);
	try {
		await tick();
		io.input.write("\x1b[B");
		invalidate();
		await tick();
		expect(io.frames().split("\x1b[2J").at(-1)).toContain("› Continue");
		id = "second";
		invalidate();
		await tick();
		io.input.write("\r");
		await tick();
		expect(decisions).toEqual(["cancelled"]);
	} finally {
		io.input.write("\x03");
		await done;
	}
});

it("selects grapheme clusters across lines and counts only the retained text against the limit", () => {
	const editor = new TerminalEditor({ multiline: true, limit: 8 });
	editor.insert("A\n家👩‍💻");
	editor.move("up", true);
	expect(editor.selectedText).toBe("\n家👩‍💻");
	editor.insert("oversize");
	expect(editor.overflow).toBe(true);
	expect(editor.selectedText).toBe("\n家👩‍💻");
	expect(editor.render(4, 2, true).lines).toEqual(["A", "\x1b[7m家👩‍💻\x1b[27m"]);
	editor.insert(" next");
	expect(editor.text).toBe("A next");
	expect(editor.overflow).toBe(false);
	editor.undo();
	expect(editor.selectedText).toBe("\n家👩‍💻");
	editor.delete();
	expect(editor.text).toBe("A");
	editor.undo();
	editor.move("right");
	expect(editor.selectedText).toBe("");
	editor.move("left", true);
	expect(editor.selectedText).toBe("👩‍💻");
	editor.backspace();
	expect(editor.text).toBe("A\n家");
});

it("keeps selection highlighting inside the visible prompt window and out of plain output", () => {
	const editor = new TerminalEditor();
	editor.insert("hideabc");
	editor.move("left", true);
	editor.move("left", true);
	const plain = editor.render(4, 1);
	expect(plain).toEqual({ lines: ["idea"], row: 0, column: 4 });
	expect(editor.render(4, 1, true)).toEqual(plain);
	editor.move("left");
	editor.move("right", true);
	expect(editor.render(4, 1, true)).toEqual({ lines: ["dea\x1b[7mb\x1b[27m"], row: 0, column: 4 });
	editor.eraseWord();
	expect(editor.text).toBe("hideac");
});

it("highlights a keyboard selection and replaces it with pasted text before sending", async () => {
	const io = tty();
	const sent: string[] = [];
	const done = launchTerminal(
		{
			read: async () => ({ title: "Notes", lines: [], status: "" }),
			async submit(text) {
				sent.push(text);
			},
		},
		io,
	);
	try {
		await tick();
		io.input.write("Keep 家!\x1b[1;2D\x1b[1;2D");
		expect(io.frames().split("\x1b[2J").at(-1)).toContain("Keep \x1b[7m家!");
		io.input.write("\x1b[200~this\x1b[201~\r");
		await tick();
		expect(sent).toEqual(["Keep this"]);
	} finally {
		io.input.write("\x03");
		await done;
	}
});

it("preserves history across a boundary delete and collapses a reversed selection to its right edge", () => {
	const field = new TerminalEditor();
	field.insert("x👋y");
	field.delete();
	field.undo();
	expect(field.text).toBe("");
	field.redo();
	field.move("left", true);
	field.move("left", true);
	expect(field.selectedText).toBe("👋y");
	field.move("right");
	expect(field.complete(["x👋"])).toEqual([]);
	field.insert("z");
	expect(field.text).toBe("x👋yz");
});
it("keeps table labels visible on empty and unusually tall screens without padding each row", () => {
	const header = [{ title: "Role" }, { title: "ID" }];
	expect(terminalTable(header, [])(5).join("")).toContain("Role");
	const data = Array.from({ length: 272 }, (_, i) => ["Agent", i]);
	const compact = terminalTable(header, data, { wrap: true })(1000);
	expect(compact.at(-1)).toContain("271");
	expect(compact.every((line) => line.length < 100)).toBe(true);
});

it("keeps vertical navigation working after extending a selection across rows", () => {
	const field = new TerminalEditor({ multiline: true });
	field.insert("abc\n123");
	field.move("up", true);
	expect(field.selectedText).toBe("\n123");
	field.move("down");
	expect(field.selectedText).toBe("");
	field.insert("4");
	expect(field.text).toBe("abc\n1234");
});
