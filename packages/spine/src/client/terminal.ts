import { copyJson, isRecord } from "../json.ts";
import { isTimerInterval } from "../platform.ts";
import { emitKeypressEvents, type Key } from "node:readline";
import { plain, columns, clipTerminal, wrapTerminal, promptWindow, splitInput } from "./terminal-text.ts";
import { choiceRows, visibleChoices, type TerminalPicker } from "./terminal-picker.ts";
export { terminalWidth, clipTerminal, wrapTerminal } from "./terminal-text.ts";
export {
	terminalBox,
	terminalTable,
	terminalTabs,
	terminalProgress,
	terminalColumns,
	terminalStack,
	terminalText,
	type TerminalColumn,
	type TerminalBlock,
	type TerminalAlignment,
} from "./terminal-layout.ts";
export { terminalConfirm, type TerminalChoice, type TerminalPicker } from "./terminal-picker.ts";
import { PassThrough, type Readable, type Writable } from "node:stream";

export interface TerminalScreen {
	readonly title: string;
	readonly lines: readonly string[];
	readonly status: string;
	readonly picker?: TerminalPicker;
}
export interface TerminalApplication {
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
		const lines = wrapTerminal(screen.lines[i] ?? "", width);
		for (let j = lines.length - 1; j >= 0 && rows.length < maxText + scroll; j--) rows.push(lines[j] ?? "");
	}
	const start = Math.min(scroll, Math.max(0, rows.length - maxText));
	const result = rows.slice(start, start + maxText).reverse();
	if (picker) result.push(...choiceRows(options, picker.empty, focus, height - result.length, width));
	while (result.length < height) result.push("");
	return { rows: [clipTerminal(screen.title, width), ...result, clipTerminal(screen.status, width)], offset: start };
}

export interface TerminalOptions {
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
	const limit = 32000;
	let input: string[] = [];
	let overflow = false;
	let cursor = 0,
		offset = 0;
	let submitting = false,
		paste = false;
	let reading: AbortController | undefined;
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
		const prompt = promptWindow(input, cursor, Math.max(0, stdout.columns - prefix.length - 1));
		const status = overflow
			? "Input too long. Edit or clear with Ctrl+U."
			: error || readError || (submitting ? "Sending…" : screen.status);
		const filter = screen.picker ? input.join("") : "";
		if (screen.picker) {
			pickerIds = visibleChoices(screen.picker, filter).map((option) => option.id);
			if (!focus || !pickerIds.includes(focus)) focus = pickerIds[0];
		}
		const { rows, offset: scroll } = terminalFrame({ ...screen, status }, stdout, offset, filter, focus);
		offset = scroll;
		rows.push(prefix + prompt.text);
		const column = prefix.length + prompt.column;
		const frame = `\x1b[H\x1b[2J${rows.join("\r\n")}\r${column ? `\x1b[${column}C` : ""}`;
		if (previous !== frame) {
			stdout.write(frame);
			previous = frame;
		}
	}
	async function update() {
		if (signal.aborted || reading || submitting) return;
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
				if (!signal.aborted && !submitting) timer = setTimeout(update, interval);
			}
		}
	}
	async function submit(cancel = false) {
		const line = input.join("").trim();
		const picker = screen.picker;
		const choose = picker && (cancel || !line.startsWith("/"));
		if ((!cancel && overflow) || submitting || (choose ? !cancel && focus === undefined : !line)) return;
		if (!cancel && line === "/quit") return stop();
		submitting = true;
		reading?.abort();
		reading = undefined;
		offset = 0;
		error = "";
		clearTimeout(timer);
		paint();
		try {
			if (choose) await picker.choose(cancel ? null : (focus ?? null), signal);
			else await app.submit(line, signal);
			focus = undefined;
			overflow = false;
			if (picker) screen = { title: screen.title, lines: [], status: "Loading…" };
			input = [];
			cursor = 0;
		} catch (e) {
			error = e instanceof Error ? e.message : "Cannot send.";
		} finally {
			submitting = false;
			paint();
			void update();
		}
	}
	function insert(text: string | undefined) {
		if (!text || (screen.picker?.filterable === false && !input.length && !text.startsWith("/"))) return;
		overflow = text.length > limit || input.join("").length + text.length > limit;
		if (overflow) return;
		const value = plain(text);
		// Include the neighboring glyphs so combining marks and joiners complete their cluster.
		const before = cursor > 0 ? 1 : 0;
		const after = cursor < input.length ? 1 : 0;
		const point = cursor - before;
		const left = input.slice(point, cursor).join("") + value;
		const part = splitInput(left + (input[cursor] ?? ""));
		input.splice(point, before + after, ...part);
		cursor = Math.min(input.length, point + splitInput(left).length);
	}
	function keypress(text: string | undefined, key: Key) {
		if (signal.aborted) return;
		if (key.name === "paste-start") {
			pasteBuffer = "";
			paste = true;
			return;
		}
		if (key.name === "paste-end") {
			if (paste && !submitting) insert(pasteBuffer);
			pasteBuffer = "";
			paste = false;
			paint();
			return;
		}
		if (paste) {
			if (!submitting && text && pasteBuffer.length <= limit) pasteBuffer += text;
			return;
		}
		if (key.ctrl && (key.name === "c" || key.name === "d")) return stop();
		if (submitting) return;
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
		} else if (key.name === "left") cursor = Math.max(0, cursor - 1);
		else if (key.name === "right") cursor = Math.min(input.length, cursor + 1);
		else if (key.name === "home") cursor = 0;
		else if (key.name === "end") cursor = input.length;
		else if (key.name === "backspace" && cursor > 0) {
			input.splice(--cursor, 1);
			overflow = false;
		} else if (key.name === "delete") {
			input.splice(cursor, 1);
			overflow = false;
		} else if (key.name === "pageup" || key.name === "pagedown") {
			if (stdout.rows < 4) return;
			const page = Math.max(1, stdout.rows - 4);
			offset += key.name === "pageup" ? page : -page;
		} else if (key.ctrl && key.name === "u") {
			overflow = false;
			input = [];
			cursor = 0;
		} else if (!key.ctrl && !key.meta && text && !text.startsWith("\x1b")) insert(text);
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
		paint();
		void update();
		await done.promise;
	} finally {
		clearTimeout(timer);
		controller.abort();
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
/** Supply CodemodeSandbox from @tome/codemode in the trusted launcher. Only source runs inside the VM. */
export interface TerminalExtension {
	readonly Sandbox: new (options: {
		timeoutMs: number;
		memoryLimitBytes: number;
	}) => {
		execute(
			source: string,
			options: { signal: AbortSignal; store: { view: unknown } },
		): Promise<{ ok: true; value: unknown } | { ok: false }>;
		close(): Promise<void>;
	};
	/** A JavaScript function body. Read the authorized JSON with load("view") and return a TerminalScreen. */
	readonly source: string;
	read(signal: AbortSignal): Promise<unknown>;
	submit: TerminalApplication["submit"];
}
function screen(value: unknown): TerminalScreen {
	if (
		!isRecord(value) ||
		typeof value.title !== "string" ||
		typeof value.status !== "string" ||
		!Array.isArray(value.lines) ||
		value.lines.length > 4096 ||
		!value.lines.every((line) => typeof line === "string") ||
		JSON.stringify(value).length > 262144
	)
		throw new Error("Invalid terminal screen.");
	return { title: value.title, lines: value.lines, status: value.status };
}
/** Render bounded views in fresh VMs without tools. The host alone handles terminal input and actions. */
export async function launchTerminalExtension(extension: TerminalExtension, options: TerminalOptions = {}) {
	if (options.signal?.aborted) return;
	const { source, Sandbox } = extension;
	if (!source.trim() || source.length > 65536) throw new Error("Invalid terminal source.");
	const sandbox = new Sandbox({ timeoutMs: 1500, memoryLimitBytes: 16 * 1024 * 1024 });
	let last: { key: string; screen: TerminalScreen } | undefined;
	try {
		await launchTerminal(
			{
				async read(signal) {
					const view = copyJson(await extension.read(signal));
					signal.throwIfAborted();
					const key = JSON.stringify(view);
					if (last?.key === key) return last.screen;
					if (key.length > 262144) throw new Error("Terminal view too large.");
					const result = await sandbox.execute(source, { store: { view }, signal });
					signal.throwIfAborted();
					if (!result.ok) throw new Error("Terminal extension failed.");
					last = { key, screen: screen(result.value) };
					return last.screen;
				},
				submit: (line, signal) => extension.submit(line, signal),
			},
			options,
		);
	} finally {
		await sandbox.close();
	}
}
