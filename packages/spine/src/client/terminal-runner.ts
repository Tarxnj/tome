import type { ReadableState } from "../state/derived.ts";
import { notifyObserver } from "../state/observer.ts";
import { isTimerInterval } from "../platform.ts";
import { emitKeypressEvents, type Key } from "node:readline";
import { cellAt, plain, columns, clipTerminal, wrapTerminal } from "./terminal-text.ts";
import { TerminalEditor } from "./terminal-editor.ts";
import { choiceRows, visibleChoices, type TerminalPicker } from "./terminal-picker.ts";
import { PassThrough, type Readable, type Writable } from "node:stream";

export interface TerminalScreen {
	readonly title: string;
	readonly lines: readonly string[];
	readonly status: string;
	readonly picker?: TerminalPicker;
}
export interface TerminalApplication {
	/** Ctrl+O inserts a line. Bracketed paste retains line breaks. */
	readonly multiline?: boolean;
	/** Notify the launcher of a changed screen. The launcher coalesces calls during a read. */
	subscribe?(invalidate: () => void): () => void;
	read(signal: AbortSignal, size?: TerminalSize): Promise<TerminalScreen>;
	submit(line: string, signal: AbortSignal): Promise<void>;
}
export interface TerminalSize {
	columns: number;
	rows: number;
}

/** Format untrusted text as plain lines. Reserve the bottom row for the prompt. */
export function renderTerminal(
	screen: TerminalScreen,
	size: TerminalSize,
	offset = 0,
	selection?: { filter: string; focus?: string },
): string[] {
	return terminalFrame(screen, size, offset, selection?.filter, selection?.focus).rows;
}

function terminalFrame(screen: TerminalScreen, size: TerminalSize, offset: number, filter = "", focus?: string) {
	const width = Math.max(1, columns(size.columns) - 1);
	if (columns(size.rows) < 3) return { rows: size.rows === 2 ? [clipTerminal(screen.status, width)] : [], offset };
	const height = size.rows - 3;
	const { picker } = screen;
	const options = picker ? visibleChoices(picker, filter) : [];
	const maxText = picker ? Math.max(0, height - Math.min(options.length || 1, 2)) : height;
	const rows: string[] = [];
	const scroll = picker ? 0 : Math.max(0, Math.trunc(offset));
	// A tail view should only wrap the visible part of a long conversation.
	for (let i = screen.lines.length - 1; i >= 0 && rows.length < maxText + scroll; i--) {
		const lines = wrapTerminal(cellAt(screen.lines, i), width);
		for (let j = lines.length - 1; j >= 0 && rows.length < maxText + scroll; j--) rows.push(cellAt(lines, j));
	}
	const start = Math.min(scroll, Math.max(0, rows.length - maxText));
	const result = rows.slice(start, start + maxText).reverse();
	if (picker) result.push(...choiceRows(options, picker.empty, focus, height - result.length, width));
	while (result.length < height) result.push("");
	return { rows: [clipTerminal(screen.title, width), ...result, clipTerminal(screen.status, width)], offset: start };
}

/** Bind a local store or a live object to one terminal. */
export function bindTerminal<T>(
	source: ReadableState<T>,
	render: (snapshot: T, size: TerminalSize) => TerminalScreen,
	submit: TerminalApplication["submit"],
): TerminalApplication {
	return {
		read: async (_signal, size) => render(source.getSnapshot(), size ?? { columns: 80, rows: 24 }),
		subscribe: (listener) => source.subscribe(listener),
		submit,
	};
}

export type TerminalTheme = Partial<Record<"title" | "prompt" | "status", number>>;
function tint(row: string, color?: number) {
	return color === undefined ? row : `\x1b[38;5;${color}m${row}\x1b[0m`;
}

export interface TerminalOptions {
	/** Trusted 256-color palette indices. Omit for plain output. */
	theme?: TerminalTheme;
	signal?: AbortSignal;
	intervalMs?: number;
	input?: Readable & { isTTY: boolean; isRaw: boolean; setRawMode(raw: boolean): unknown };
	output?: Writable & TerminalSize & { isTTY: boolean };
}

/** Run an interactive view until /quit, EOF, Ctrl+C or cancellation. Only the application owns the work. */
export async function launchTerminal(app: TerminalApplication, options: TerminalOptions = {}) {
	const { input: stdin = process.stdin, output: stdout = process.stdout } = options;
	if (options.signal?.aborted) return;
	if (!stdin.isTTY || !stdout.isTTY) throw new Error("Open an interactive terminal to use this view.");
	if (!stdin.readable || !stdout.writable) return;
	const interval = options.intervalMs ?? 1000;
	if (!isTimerInterval(interval) || interval < 50) throw new RangeError("Invalid refresh interval.");
	const colors = { ...options.theme };
	for (const index of Object.values(colors))
		if (!Number.isInteger(index) || index < 0 || index > 255) throw new RangeError("Invalid terminal color.");
	const keys = new PassThrough();
	const controller = new AbortController();
	const { signal } = controller;
	const done = Promise.withResolvers<void>();
	const stop = () => {
		controller.abort();
		done.resolve();
	};
	const raw = stdin.isRaw;
	const paused = stdin.readableFlowing !== true;
	let screen: TerminalScreen = { title: "", lines: [], status: "Connecting…" };
	const input = new TerminalEditor({ multiline: app.multiline ?? false });
	let offset = 0;
	let submitting = false;
	let paste: "idle" | "collecting" | "discard" = "idle";
	let reading: AbortController | undefined;
	let pending = false;
	let detach: (() => void) | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let previous = "",
		error = "",
		readError = "";
	let focus: string | undefined;
	let pasteBuffer = "";
	let pickerIds: string[] = [];
	function size() {
		return { columns: stdout.columns, rows: stdout.rows };
	}
	function paint() {
		if (signal.aborted || !stdout.writable) return;
		const prefix = stdout.columns > 2 ? "› " : "";
		const prompt = input.render(
			Math.max(0, stdout.columns - prefix.length - 1),
			Math.max(1, Math.min(6, stdout.rows - 3)),
		);
		const status = input.overflow
			? "Input too long. Edit or clear with Ctrl+U."
			: error || readError || (submitting ? "Sending…" : screen.status);
		const filter = screen.picker ? input.text : "";
		if (screen.picker) {
			pickerIds = visibleChoices(screen.picker, filter).map((option) => option.id);
			if (!focus || !pickerIds.includes(focus)) focus = pickerIds[0];
		}
		const { rows, offset: scroll } = terminalFrame(
			{ ...screen, status },
			{ columns: stdout.columns, rows: Math.max(1, stdout.rows - prompt.lines.length + 1) },
			offset,
			filter,
			focus,
		);
		offset = scroll;
		if (rows.length > 1) rows[0] = tint(cellAt(rows, 0), colors.title);
		if (rows.length) rows[rows.length - 1] = tint(cellAt(rows, rows.length - 1), colors.status);
		rows.push(...prompt.lines.map((line, i) => (i ? " ".repeat(prefix.length) : tint(prefix, colors.prompt)) + line));
		const rise = prompt.lines.length - 1 - prompt.row;
		const column = prefix.length + prompt.column;
		const frame = `\x1b[H\x1b[2J${rows.join("\r\n")}\r${rise ? `\x1b[${rise}A` : ""}${column ? `\x1b[${column}C` : ""}`;
		if (previous !== frame) {
			stdout.write(frame);
			previous = frame;
		}
	}
	function queueUpdate() {
		queueMicrotask(() => {
			if (pending) void update();
		});
	}
	function invalidate() {
		if (signal.aborted || pending || submitting) return;
		pending = true;
		if (!reading) queueUpdate();
	}
	async function update() {
		if (signal.aborted || reading || submitting) return;
		pending = false;
		clearTimeout(timer);
		const request = new AbortController();
		reading = request;
		try {
			const next = await app.read(AbortSignal.any([signal, request.signal]), size());
			if (request.signal.aborted) return;
			screen = next;
			readError = "";
		} catch (e) {
			if (request.signal.aborted) return;
			readError = e instanceof Error ? e.message : "Cannot refresh.";
			screen = { title: "", lines: [], status: "" };
		} finally {
			if (reading === request) {
				reading = undefined;
				paint();
				if (!signal.aborted && !submitting) {
					if (pending) queueUpdate();
					else if (!app.subscribe || options.intervalMs !== undefined) timer = setTimeout(update, interval);
				}
			}
		}
	}
	async function submit(cancel = false) {
		const line = input.text.trim();
		const picker = screen.picker;
		const choose = picker && (cancel || !line.startsWith("/"));
		if (submitting || (!cancel && input.overflow)) return;
		const selection = cancel ? null : (focus ?? null);
		// A picker needs an actual row and room for the selection marker and label.
		if (choose ? !cancel && (selection === null || stdout.rows < 4 || stdout.columns < 5) : !line) return;
		if (!cancel && line === "/quit") return stop();
		submitting = true;
		reading?.abort();
		reading = undefined;
		offset = 0;
		error = "";
		clearTimeout(timer);
		paint();
		try {
			if (choose) await picker.choose(selection, signal);
			else await app.submit(line, signal);
			focus = undefined;
			if (picker) screen = { title: screen.title, lines: [], status: "Loading…" };
			input.reset();
		} catch (e) {
			error = e instanceof Error ? e.message : "Cannot send.";
		} finally {
			submitting = false;
			paint();
			void update();
		}
	}
	function insert(text: string | undefined) {
		if (!text || (screen.picker?.filterable === false && !input.text && !text.startsWith("/"))) return;
		input.insert(screen.picker ? plain(text) : text);
	}
	function keypress(text: string | undefined, key: Key) {
		if (signal.aborted) return;
		if (key.name === "paste-start") {
			pasteBuffer = "";
			paste = submitting ? "discard" : "collecting";
			return;
		}
		if (key.name === "paste-end") {
			if (paste === "collecting") insert(pasteBuffer);
			pasteBuffer = "";
			paste = "idle";
			paint();
			return;
		}
		if (paste !== "idle") {
			if (paste === "collecting" && text && pasteBuffer.length <= input.limit) pasteBuffer += text;
			return;
		}
		if (key.ctrl && (key.name === "c" || key.name === "d")) return stop();
		if (submitting) return;
		if (!screen.picker && input.multiline && key.ctrl && key.name === "o") {
			input.insert("\n");
			paint();
			return;
		}
		if (key.name === "return" || key.name === "enter") {
			void submit();
			return;
		}
		if (screen.picker && key.name === "escape") {
			void submit(true);
			return;
		}
		if (
			screen.picker &&
			(key.name === "up" || key.name === "down" || key.name === "pageup" || key.name === "pagedown")
		) {
			const delta = key.name.startsWith("page") ? Math.max(1, stdout.rows - 4) : 1;
			const index = pickerIds.indexOf(focus ?? "");
			focus =
				pickerIds[Math.min(pickerIds.length - 1, Math.max(0, index + (key.name.endsWith("up") ? -delta : delta)))];
		} else if (
			key.name === "left" ||
			key.name === "right" ||
			key.name === "up" ||
			key.name === "down" ||
			key.name === "home" ||
			key.name === "end"
		)
			input.move(key.name);
		else if (key.name === "backspace") input.backspace();
		else if (key.name === "delete") input.delete();
		else if (key.name === "pageup" || key.name === "pagedown") {
			if (stdout.rows < 4) return;
			const page = Math.max(1, stdout.rows - 4);
			offset += key.name === "pageup" ? page : -page;
		} else if (key.ctrl && key.name === "u") input.clear();
		else if (key.ctrl && key.name === "w") input.eraseWord();
		else if (key.ctrl && key.name === "z") input.undo();
		else if (key.ctrl && key.name === "y") input.redo();
		else if (!key.ctrl && !key.meta && text && !text.startsWith("\x1b")) insert(text);
		paint();
	}
	function resize() {
		reading?.abort();
		reading = undefined;
		paint();
		clearTimeout(timer);
		void update();
	}
	try {
		options.signal?.addEventListener("abort", stop, { once: true });
		stdin.setRawMode(true);
		stdout.write("\x1b[?1049h\x1b[?2004h");
		emitKeypressEvents(keys);
		keys.on("keypress", keypress);
		stdin.once("end", stop).once("close", stop).once("error", done.reject);
		stdin.pipe(keys);
		stdout.on("resize", resize).once("close", stop).once("finish", stop).once("error", done.reject);
		process.once("SIGTERM", stop);
		process.once("SIGINT", stop);
		if (!signal.aborted) detach = app.subscribe?.(invalidate);
		paint();
		void update();
		await done.promise;
	} finally {
		clearTimeout(timer);
		controller.abort();
		if (detach) notifyObserver(detach);
		options.signal?.removeEventListener("abort", stop);
		process.off("SIGTERM", stop);
		process.off("SIGINT", stop);
		stdout.off("resize", resize).off("close", stop).off("finish", stop).off("error", done.reject);
		stdin.off("end", stop).off("close", stop).off("error", done.reject);
		stdin.unpipe(keys);
		keys.destroy();
		stdin.setRawMode(raw);
		if (paused) stdin.pause();
		else if (stdin.readable) stdin.resume();
		if (stdout.writable) stdout.write("\x1b[?2004l\x1b[?1049l");
	}
}
