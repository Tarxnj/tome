import { BoardFrameSchema, type BoardChange, type BoardSync } from "@tome/shared";
import { ResponseError } from "@tome/kit/client";
import { createDrawing } from "./board-history.js";
import { protect } from "./protect-edits.js";
import { notesClient } from "./notes-client.js";

type Motion = Pick<BoardSync, "camera" | "pointer" | "draft">;
export type BoardView = ReturnType<ReturnType<typeof createDrawing>["view"]> & {
	disconnected: boolean;
	error: string;
	denied: boolean;
};
const leaving = new Map<string, Promise<void>>();
// A closed panel cannot write to disk. Resume in this tab only after the host verifies the same audience.
const unfinished = new Map<string, { tab: string; board: ReturnType<typeof createDrawing> }>();

export function attachBoard(path: string, guest: boolean, publish: (view: BoardView) => void) {
	let board = createDrawing();
	let tab: string = crypto.randomUUID();
	let opening = true;
	let motion: Motion = {};
	let moved = false,
		closed = false,
		denied = false;
	let retry = 0;
	let error = "";
	let timer: ReturnType<typeof setTimeout> | undefined;
	let inFlight: Promise<void> | undefined;
	let due = Infinity;
	let previousPeers = "";
	const lifetime = new AbortController();

	function schedule(ms = 0) {
		const next = performance.now() + ms;
		if (opening || closed || denied || inFlight || next >= due) return;
		clearTimeout(timer);
		due = next;
		timer = setTimeout(poll, ms);
	}
	function show() {
		if (closed) return;
		const state = board.view();
		protect(tab, state.pending);
		publish({ ...state, error, denied, disconnected: retry > 0 });
	}
	function write(action: () => void) {
		if (closed || denied || retry) return;
		error = "";
		action();
		show();
		schedule();
	}

	async function exchange() {
		const state = board.next();
		moved = false;
		const message: BoardSync = { tab, ...state, ...motion };
		try {
			const client = await notesClient(guest);
			const frame = await client.requestData(BoardFrameSchema, path, {
				method: "POST",
				body: JSON.stringify(message),
				signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(10_000)]),
			});
			if (lifetime.signal.aborted) return;
			if (state?.batch && frame.committed === undefined) throw new Error("Missing board acknowledgement.");
			const saved = unfinished.get(path);
			if (saved) {
				unfinished.delete(path);
				protect(path, false);
				if (saved.board.next()?.token === frame.token && frame.access === "edit") {
					board = saved.board;
					retry = 0;
					show();
					return;
				}
				board.reject(false);
			}
			const old = board.view().frame;
			const peers = JSON.stringify(frame.people);
			const changed =
				frame.reset ||
				frame.version !== old?.version ||
				frame.title !== old?.title ||
				frame.access !== old?.access ||
				peers !== previousPeers;
			board.receive(frame);
			if (frame.reset || frame.access !== "edit") motion = motion.camera ? { camera: motion.camera } : {};
			previousPeers = peers;
			const recovered = retry > 0;
			retry = 0;
			if (changed || recovered || state?.batch) show();
		} catch (cause) {
			if (lifetime.signal.aborted) return;
			if (cause instanceof ResponseError && cause.status >= 400 && cause.status < 500 && cause.status !== 429) {
				board.reject(cause.status === 409);
				motion = {};
				denied = !state?.batch || cause.status === 401 || cause.status === 404;
				if (denied && unfinished.delete(path)) protect(path, false);
				error = cause.message;
				retry = 0;
			} else retry = Math.min(5000, retry ? retry * 2 : 500);
			show();
		}
	}
	function poll() {
		due = Infinity;
		if (closed || inFlight || denied) return;
		inFlight = exchange().finally(() => {
			inFlight = undefined;
			const state = board.view();
			schedule(
				retry || (state.pending ? 0 : moved ? 75 : document.hidden ? 3000 : state.frame?.people.length ? 220 : 900),
			);
		});
	}
	function wake() {
		schedule();
	}
	function begin() {
		tab = unfinished.get(path)?.tab ?? tab;
		opening = false;
		wake();
	}
	const previous = leaving.get(path);
	if (previous) void previous.then(begin);
	else begin();
	window.addEventListener("online", wake);
	document.addEventListener("visibilitychange", wake);

	async function drain() {
		try {
			await inFlight;
			while (board.next()?.batch && !denied && !retry) await exchange();
			if (!denied && board.view().pending) {
				unfinished.set(path, { tab, board });
				protect(path, true);
			}
			if (denied || retry) return;
			const client = await notesClient(guest);
			await client.requestJson(path, {
				method: "POST",
				body: JSON.stringify({ tab, leave: true }),
				signal: AbortSignal.timeout(1800),
			});
		} catch {
			console.debug("Board presence will expire on the host.");
		} finally {
			protect(tab, false);
			lifetime.abort();
			leaving.delete(path);
		}
	}

	return {
		change: (changes: BoardChange[]) => write(() => board.change(changes)),
		undo: () => write(board.undo),
		redo: () => write(board.redo),
		clear: () => write(board.clear),
		motion(next: Motion) {
			motion = next;
			moved = true;
			if (!retry) schedule(75);
		},
		retry: wake,
		close() {
			closed = true;
			clearTimeout(timer);
			window.removeEventListener("online", wake);
			document.removeEventListener("visibilitychange", wake);
			if (board.view().frame) {
				if (!board.next()?.batch) lifetime.abort();
				leaving.set(path, drain());
			} else lifetime.abort();
		},
	};
}
export type BoardSession = ReturnType<typeof attachBoard>;
