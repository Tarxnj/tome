import { createHash } from "node:crypto";
import { checkTerminalSize } from "./terminal-process.ts";
import { readReplay, type TerminalCursor } from "./terminal-connection.ts";

/** The service counts raw bytes. A tmux capture also needs to identify a rewritten or scrolled screen. */
export interface TerminalReadCursor extends TerminalCursor {
	readonly digest?: string;
}

export interface TerminalObservation {
	readonly cursor: TerminalReadCursor;
	readonly text: string;
	readonly skipped: number;
	readonly reset: boolean;
	/** The shell exited. Its final bytes may still be available briefly. */
	readonly closed?: true;
	readonly columns: number;
	readonly rows: number;
	readonly foreground: "shell" | "program" | "unknown";
	readonly command?: string;
}

const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

// tmux returns rendered history, so a byte position is useful only while its prefix still matches.
function transcript(instance: string, text: string, previous?: TerminalReadCursor) {
	const bytes = Buffer.from(text);
	const offset =
		previous?.instance === instance &&
		previous.offset <= bytes.length &&
		previous.digest === digest(bytes.subarray(0, previous.offset))
			? previous.offset
			: 0;
	return {
		cursor: { instance, offset: bytes.length, digest: digest(bytes) },
		text: bytes.toString("utf8", offset),
		skipped: 0,
		reset: previous !== undefined && (previous.instance !== instance || previous.offset !== offset),
	};
}

export function tmuxObservation(value: string, cursor?: TerminalReadCursor): TerminalObservation {
	const line = value.indexOf("\n");
	const header = /^(\d+:\d+:%\d+) (\d+) (\d+) (.*)$/.exec(value.slice(0, line));
	if (line < 0 || !header?.[1]) throw new Error("Unexpected tmux pane information.");
	const columns = Number(header[2]);
	const rows = Number(header[3]);
	checkTerminalSize(columns, rows);
	const command = header[4];
	const shell = command && /^(?:.*\/)?-?(?:bash|sh|dash|ash|ksh|zsh|fish|tcsh|csh|nu)$/.test(command);
	return {
		...transcript(header[1], value.slice(line + 1).trimEnd(), cursor),
		columns,
		rows,
		foreground: command ? (shell ? "shell" : "program") : "unknown",
		...(command && { command }),
	};
}

export function serviceObservation(
	reply: Record<string, unknown> | undefined,
	cursor?: TerminalReadCursor,
): TerminalObservation {
	if (typeof reply?.text !== "string") throw new Error("No such terminal.");
	const { text, foreground } = reply;
	// A running service can predate support for byte positions in text reads.
	if (reply.instance === undefined)
		return { ...transcript("legacy", text, cursor), columns: 0, rows: 0, foreground: "unknown" };
	const { instance, end, skipped, columns, rows } = readReplay(reply, cursor);
	if (foreground !== "program" && foreground !== "shell" && foreground !== "unknown")
		throw new Error("Unexpected terminal observation.");
	return {
		cursor: { instance, offset: end },
		skipped,
		text,
		reset: !!cursor && cursor.instance !== instance,
		...(reply.closed === true && { closed: true }),
		columns,
		rows,
		foreground,
	};
}
