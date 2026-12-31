import { setTimeout as delay } from "node:timers/promises";
import { defineState, type ToolExecutionApi } from "@tome/agent";
import type { TerminalObservation, TerminalReadCursor, TerminalSessions } from "@tome/environments/node";

// A conversation owns its read positions. No terminal contents or commands are stored here.
const positions = defineState<Record<string, TerminalReadCursor>>({
	namespace: "workspace.terminal-positions",
	forkPolicy: "initial",
	initial: () => ({}),
});

export async function forgetPosition(api: ToolExecutionApi, id: string) {
	await api.updateState(positions, (previous) => {
		const next = { ...previous };
		delete next[id];
		return next;
	});
}

export function tail(text: string, lines?: number) {
	const visible = lines ? text.split("\n").slice(-lines).join("\n") : text;
	return visible.slice(-32000).replace(/^\p{Surrogate}/u, "");
}

type WaitFor = "shell" | "output" | { pattern: string };

type ReadOptions = {
	lines: number | undefined;
	condition: WaitFor | undefined;
	timeoutMs: number | undefined;
	input: readonly [text: string, key: Parameters<TerminalSessions["send"]>[2]] | undefined;
};

function sameOutput(before: TerminalReadCursor | undefined, after: TerminalReadCursor) {
	return before?.instance === after.instance && before.offset === after.offset && before.digest === after.digest;
}

function hasCommandOutput(text: string, line: string) {
	const echo = text.indexOf(line);
	// With echo off, wait for a line break. A prompt or partial echo can arrive on its own.
	if (echo < 0) return text.includes("\n") && !line.startsWith(text);
	return text.slice(echo + line.length).trim().length > 0;
}

export async function terminalOutput(
	api: ToolExecutionApi,
	sessions: TerminalSessions,
	id: string,
	name: string,
	{ lines, condition, timeoutMs = 5000, input }: ReadOptions,
) {
	const cursor = (await api.readState(positions))[id];
	// Return any unread text, but only test the condition against output since this submission.
	const before = input ? await sessions.observe(name, cursor, api.signal) : undefined;
	if (input) {
		api.signal.throwIfAborted();
		await sessions.send(name, ...input);
	}
	const deadline = condition ? AbortSignal.timeout(timeoutMs) : undefined;
	const signal = deadline ? AbortSignal.any([api.signal, deadline]) : api.signal;
	let sample: TerminalObservation | undefined;
	let pendingLine = input?.[1] === "Enter" && before?.foreground !== "program" ? input[0].trimEnd() : undefined;
	let idleCursor: TerminalReadCursor | undefined;
	let timedOut = false;
	try {
		for (;;) {
			sample = await sessions.observe(name, before?.cursor ?? cursor, signal);
			if (!condition || sample.closed) break;
			if (condition === "shell") {
				if (sample.foreground === "program") pendingLine = undefined;
				// The foreground report can arrive before the job's final output.
				const idle =
					sample.foreground === "shell" &&
					(pendingLine === undefined || hasCommandOutput(sample.text, pendingLine));
				if (idle && sameOutput(idleCursor, sample.cursor)) break;
				idleCursor = idle ? sample.cursor : undefined;
			} else {
				// Skip one input echo. The program can repeat that text in its response.
				const output = input?.[0] ? sample.text.replace(input[0], "") : sample.text;
				if (condition === "output" ? output.trim() : output.includes(condition.pattern)) break;
			}
			await delay(100, undefined, { signal });
		}
	} catch (error) {
		api.signal.throwIfAborted();
		if (!deadline?.aborted) throw error;
		timedOut = true;
	}
	api.signal.throwIfAborted();
	const text = [sample?.reset ? "" : before?.text, sample?.text].filter(Boolean).join("\n");
	const visible = tail(text, lines);
	const next = sample?.cursor ?? before?.cursor;
	if (next) {
		await api.updateState(positions, (state) => ({ ...state, [id]: next }));
	}
	const reset = !!(sample?.reset || before?.reset);
	const skipped = (sample?.skipped ?? 0) + (before?.skipped ?? 0);
	const notes: string[] = [];
	if (sample?.closed) notes.push("The terminal has ended.");
	else if (timedOut) notes.push(`Timed out after ${timeoutMs} ms. The command was not interrupted.`);
	else if (condition === "shell") notes.push("The shell is in the foreground.");
	if (reset) notes.push("The terminal was replaced or its history changed. Showing the retained text.");
	if (skipped) notes.push(`Skipped ${skipped} bytes of earlier output that the terminal no longer retains.`);
	if (visible) notes.push(visible);
	return {
		text: notes.join("\n") || "No new output.",
		details: {
			...(sample?.closed && { closed: true }),
			timedOut,
			foreground: sample?.foreground ?? "unknown",
			skipped,
			reset,
			truncated: visible.length < text.length,
		},
	};
}
