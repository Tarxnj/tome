import type { ReadableState } from "../state/derived.ts";
import { notifyObserver } from "../state/observer.ts";
import { isTimerInterval, raceWithAbort } from "../platform.ts";
import { emitKeypressEvents, type Key } from "node:readline";
import { cellAt, plain, terminalWidth } from "./terminal-text.ts";
import { terminalFrame, viewport } from "./terminal-frame.ts";
import type { TerminalMouseEvent } from "./terminal-mouse.ts";
import type { TerminalKey } from "./terminal-keyboard.ts";
import { terminalInput } from "./terminal-input.ts";
import type { TerminalContent, TerminalCapabilities } from "./terminal-content.ts";
import { TerminalEditor } from "./terminal-editor.ts";
import { visibleChoices, type TerminalPicker } from "./terminal-picker.ts";
import type { Readable, Writable } from "node:stream";

export interface TerminalOverlay {
	readonly id: string;
	readonly screen: Omit<TerminalScreen, "overlay">;
	readonly width?: number;
	readonly height?: number;
	submit?(line: string, signal: AbortSignal): Promise<void>;
	dismiss?(signal: AbortSignal): Promise<void>;
}
export interface TerminalScreen {
	readonly content?: TerminalContent;
	readonly overlay?: TerminalOverlay;
	readonly title: string;
	readonly lines: readonly string[];
	readonly status: string;
	readonly picker?: TerminalPicker;
}
export interface TerminalApplication {
	/** Tab extends a nonempty draft from these choices. Pickers and dialogs keep their own input. */
	readonly completions?:
		| readonly string[]
		| ((prefix: string, signal: AbortSignal) => readonly string[] | Promise<readonly string[]>);
	/** Receive enhanced keyboard reports outside dialogs and paste. Return true to consume a key. */
	onKey?(key: TerminalKey): boolean;
	/** Closing the owner also ends any active terminal, including a pending read. */
	readonly signal?: AbortSignal;
	/** Release resources when the launcher exits, including failed startup. */
	close?(): void | Promise<void>;
	/** Ctrl+O or a reported Shift+Enter inserts a line. Bracketed paste retains line breaks. */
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
	return terminalFrame(
		screen.overlay?.screen ?? screen,
		viewport(screen, size),
		offset,
		selection?.filter,
		selection?.focus,
	).rows;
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
	/** Render one accessible snapshot without changing terminal modes. */
	mode?: "interactive" | "plain";
	capabilities?: Partial<TerminalCapabilities>;
	mouse?: boolean;
	/** Enable extended reporting on a terminal supporting the Kitty keyboard protocol. */
	keyboard?: "standard" | "kitty";
	/** Trusted 256-color palette indices. Omit for plain output. */
	theme?: TerminalTheme;
	signal?: AbortSignal;
	intervalMs?: number;
	input?: Readable & { isTTY: boolean; isRaw: boolean; setRawMode(raw: boolean): unknown };
	/** A plain snapshot can target any writable stream. Missing dimensions default to 80 by 24. */
	output?: Writable & Partial<TerminalSize> & { isTTY?: boolean };
}

/** Run an interactive view until /quit, EOF, Ctrl+C or cancellation. Only the application owns the work. */
export async function launchTerminal(app: TerminalApplication, options: TerminalOptions = {}) {
	try {
		await runTerminal(app, options);
	} finally {
		await app.close?.();
	}
}

async function runTerminal(app: TerminalApplication, options: TerminalOptions) {
	const { input: stdin = process.stdin, output: stdout = process.stdout } = options;
	const owner =
		app.signal && options.signal ? AbortSignal.any([app.signal, options.signal]) : (app.signal ?? options.signal);
	if (owner?.aborted) return;
	function size(): TerminalSize {
		return { columns: stdout.columns ?? 80, rows: stdout.rows ?? 24 };
	}
	if (options.mode === "plain") {
		const signal = owner ?? new AbortController().signal;
		const bounds = size();
		const screen = await raceWithAbort(app.read(signal, bounds), signal);
		if (!signal.aborted) stdout.write(`${renderTerminal(screen, bounds).join("\n").trimEnd()}\n`);
		return;
	}
	if (!stdin.isTTY || !stdout.isTTY) throw new Error("Open an interactive terminal to use this view.");
	if (!stdin.readable || !stdout.writable) return;
	const interval = options.intervalMs ?? 1000;
	if (!isTimerInterval(interval) || interval < 50) throw new RangeError("Invalid refresh interval.");
	const colors = { ...options.theme };
	for (const index of Object.values(colors))
		if (!Number.isInteger(index) || index < 0 || index > 255) throw new RangeError("Invalid terminal color.");
	const capabilities = {
		...options.capabilities,
		color: options.capabilities?.color ?? false,
		images: options.capabilities?.images ?? "none",
	};
	const enhanced = options.keyboard === "kitty";
	const keys = terminalInput(options.mouse ? mouse : undefined, enhanced ? keyboard : undefined);
	let hits = new Map<number, string>();
	let kittyCount = 0;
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
	const base = { input: new TerminalEditor({ multiline: app.multiline ?? false }), offset: 0 };
	let input = base.input;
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
	let completionHint = "";
	let completing: AbortController | undefined;
	function cancelCompletion() {
		completionHint = "";
		completing?.abort();
		completing = undefined;
	}
	async function complete(source: NonNullable<TerminalApplication["completions"]>) {
		const prefix = input.completionPrefix;
		if (!prefix) return;
		const work = new AbortController();
		completing = work;
		try {
			const result = typeof source === "function" ? source(prefix, work.signal) : source;
			const choices = Array.isArray(result) ? result : await result;
			if (work.signal.aborted) return;
			const matches = input.complete(choices);
			if (matches.length > 1)
				completionHint = matches
					.slice(0, 100)
					.map((value) => value.trimEnd())
					.join("  ");
		} catch (e) {
			if (!work.signal.aborted) completionHint = e instanceof Error ? e.message : "Cannot complete.";
		} finally {
			if (completing === work) {
				completing = undefined;
				paint();
			}
		}
	}
	let pasteBuffer = "";
	let pickerIds: string[] = [];
	function clearImages() {
		if (capabilities.images !== "kitty") return "";
		return Array.from({ length: kittyCount }, (_, index) => `\x1b_Ga=d,d=i,i=${index + 1},q=2\x1b\\`).join("");
	}
	function display(next: TerminalScreen) {
		if (next.overlay || next.picker) cancelCompletion();
		if (
			(screen.overlay?.screen ?? screen).picker?.confirmation !== (next.overlay?.screen ?? next).picker?.confirmation
		)
			focus = undefined;
		if (screen.overlay?.id !== next.overlay?.id) {
			if (!screen.overlay) base.offset = offset;
			input = next.overlay ? new TerminalEditor({ multiline: false }) : base.input;
			offset = next.overlay ? 0 : base.offset;
			focus = undefined;
			error = "";
			if (paste === "collecting") paste = "discard";
		}
		screen = next;
	}
	function paint() {
		try {
			draw();
		} catch (error) {
			done.reject(error);
		}
	}
	function draw() {
		if (signal.aborted || !stdout.writable) return;
		const visible = screen.overlay?.screen ?? screen;
		const view = viewport(screen, size());
		const prefix = view.columns > 2 ? "› " : "";
		const prompt = input.render(
			Math.max(0, view.columns - prefix.length - 1),
			Math.max(1, Math.min(6, view.rows - 3)),
			true,
		);
		const status = input.overflow
			? "Input too long. Edit or clear with Ctrl+U."
			: error || readError || (submitting ? "Sending…" : completionHint || visible.status);
		const filter = visible.picker ? input.text : "";
		if (visible.picker) {
			pickerIds = visibleChoices(visible.picker, filter).map((option) => option.id);
			if (!focus || !pickerIds.includes(focus)) focus = pickerIds[0];
		} else {
			pickerIds = [];
			focus = undefined;
		}
		const frame = terminalFrame(
			{ ...visible, status },
			{ columns: view.columns, rows: Math.max(1, view.rows - prompt.lines.length + 1) },
			offset,
			filter,
			focus,
			capabilities,
		);
		const { rows, images } = frame;
		offset = frame.offset;
		hits = frame.choices;
		if (!hits.size) focus = undefined;
		if (rows.length > 1) rows[0] = tint(cellAt(rows, 0), colors.title);
		if (rows.length) rows[rows.length - 1] = tint(cellAt(rows, rows.length - 1), colors.status);
		rows.push(...prompt.lines.map((line, i) => (i ? " ".repeat(prefix.length) : tint(prefix, colors.prompt)) + line));
		const row = view.top + rows.length - prompt.lines.length + prompt.row + 1;
		const column = view.left + prefix.length + prompt.column + 1;
		const position = (row: number) => `\x1b[${view.top + row + 1};${view.left + 1}H`;
		let buffer = "\x1b[H\x1b[2J";
		if (screen.overlay) {
			buffer += terminalFrame(screen, size(), base.offset).rows.join("\r\n");
			for (const [line, value] of rows.entries()) {
				const gap = Math.max(0, view.columns - 1 - terminalWidth(value));
				buffer += position(line) + value + " ".repeat(gap);
			}
		} else buffer += rows.join("\r\n");
		for (const image of images) buffer += position(image.row) + image.sequence;
		buffer += `\x1b[${row};1H\r`;
		if (column > 1) buffer += `\x1b[${column - 1}C`;
		if (previous !== buffer) {
			stdout.write(clearImages() + buffer);
			kittyCount = images.length;
			previous = buffer;
		}
	}
	function mouse(event: TerminalMouseEvent) {
		if (signal.aborted || submitting || paste !== "idle") return;
		const view = viewport(screen, size());
		const row = event.row - view.top;
		if (row < 0 || row >= view.rows || event.column < view.left || event.column >= view.left + view.columns) return;
		const picker = (screen.overlay?.screen ?? screen).picker;
		if (event.kind === "wheel") {
			if (picker) {
				const current = pickerIds.indexOf(focus ?? "");
				focus =
					pickerIds[Math.max(0, Math.min(pickerIds.length - 1, current + (event.direction === "up" ? -1 : 1)))];
			} else offset += event.direction === "up" ? 3 : -3;
			paint();
		} else if (event.button === "left" && event.kind === "press" && picker) {
			const id = hits.get(row);
			if (id) {
				focus = id;
				paint();
				void submit();
			}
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
			display(next);
			readError = "";
		} catch (e) {
			if (request.signal.aborted) return;
			readError = e instanceof Error ? e.message : "Cannot refresh.";
			display({ title: "", lines: [], status: "" });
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
		const view = viewport(screen, size());
		const { overlay } = screen;
		const picker = (overlay?.screen ?? screen).picker;
		const choose = picker && (cancel || !!overlay || !line.startsWith("/"));
		if (submitting || (!cancel && input.overflow)) return;
		if (!cancel && line === "/quit") return stop();
		if (picker?.confirmation !== undefined && !choose) return;
		const selection = cancel ? null : (focus ?? null);
		// A picker needs an actual row and room for the selection marker and label.
		if (choose ? !cancel && (selection === null || !hits.size || view.columns < 5) : !line && !cancel) return;
		submitting = true;
		reading?.abort();
		reading = undefined;
		offset = 0;
		error = "";
		clearTimeout(timer);
		paint();
		try {
			if (choose) await picker.choose(selection, signal);
			else if (overlay) {
				if (cancel) await overlay.dismiss?.(signal);
				else if (overlay.submit) await overlay.submit(line, signal);
				else return;
			} else await app.submit(line, signal);
			focus = undefined;
			if (picker && !overlay) screen = { title: screen.title, lines: [], status: "Loading…" };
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
		const picker = (screen.overlay?.screen ?? screen).picker;
		if (!text || (picker?.filterable === false && !input.text && !text.startsWith("/"))) return;
		input.insert(picker ? plain(text) : text);
	}
	function keyboard(event: TerminalKey) {
		if (signal.aborted || paste !== "idle") return;
		const { name, phase, ctrl, alt, shift, meta, super: command, hyper, text } = event;
		if (phase !== "release" && ctrl && (name === "c" || name === "d")) return stop();
		if (app.onKey && !screen.overlay && !screen.picker) {
			try {
				if (app.onKey(event)) return;
			} catch (failure) {
				done.reject(failure);
				return;
			}
		}
		if (phase === "release" || (phase === "repeat" && (name === "enter" || name === "escape" || name === "tab")))
			return;
		if (command || hyper || meta || (alt && !text)) return;
		keypress(text, { name, ctrl, shift });
	}
	function keypress(text: string | undefined, key: Key) {
		if (signal.aborted) return;
		cancelCompletion();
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
		const picker = (screen.overlay?.screen ?? screen).picker;
		if (key.name === "tab" && app.completions && !picker && !screen.overlay) {
			void complete(app.completions);
			return;
		}
		if (!picker && input.multiline && ((key.ctrl && key.name === "o") || (key.shift && key.name === "enter"))) {
			input.insert("\n");
			paint();
			return;
		}
		if (key.name === "return" || key.name === "enter") {
			void submit();
			return;
		}
		if ((picker || screen.overlay) && key.name === "escape") {
			void submit(true);
			return;
		}
		if (picker && (key.name === "up" || key.name === "down" || key.name === "pageup" || key.name === "pagedown")) {
			const delta = key.name.startsWith("page") ? Math.max(1, viewport(screen, size()).rows - 4) : 1;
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
			input.move(key.name, key.shift);
		else if (key.name === "backspace") input.backspace();
		else if (key.name === "delete") input.delete();
		else if (key.name === "pageup" || key.name === "pagedown") {
			const rows = viewport(screen, size()).rows;
			if (rows < 4) return;
			const page = Math.max(1, rows - 4);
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
		owner?.addEventListener("abort", stop, { once: true });
		stdin.setRawMode(true);
		stdout.write(
			`\x1b[?1049h\x1b[?2004h${enhanced ? "\x1b[>31u" : ""}${options.mouse ? "\x1b[?1000h\x1b[?1006h" : ""}`,
		);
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
		cancelCompletion();
		if (detach) notifyObserver(detach);
		owner?.removeEventListener("abort", stop);
		process.off("SIGTERM", stop);
		process.off("SIGINT", stop);
		stdout.off("resize", resize).off("close", stop).off("finish", stop).off("error", done.reject);
		stdin.off("end", stop).off("close", stop).off("error", done.reject);
		stdin.unpipe(keys);
		keys.destroy();
		stdin.setRawMode(raw);
		if (paused) stdin.pause();
		else if (stdin.readable) stdin.resume();
		if (stdout.writable)
			stdout.write(
				`${clearImages()}${options.mouse ? "\x1b[?1006l\x1b[?1000l" : ""}${enhanced ? "\x1b[<u" : ""}\x1b[?2004l\x1b[?1049l`,
			);
	}
}
