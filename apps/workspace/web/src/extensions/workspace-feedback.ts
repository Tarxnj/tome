import type { WorkspaceReport } from "@tome/shared";
import { requestJson } from "@/lib/http-client";
import { isPairedDevice } from "@/lib/session-token";

type Failure = Omit<Extract<WorkspaceReport, { state: "failed" }>, "name" | "revision">;
export type ControlCheck = Failure | { state: "loaded" };

export class ControlDefinitionError extends Error {}

export function controlFailure(phase: Failure["phase"], error?: unknown): Failure {
	const kind =
		error instanceof ReferenceError
			? "ReferenceError"
			: error instanceof TypeError
				? "TypeError"
				: error instanceof SyntaxError
					? "SyntaxError"
					: error instanceof RangeError
						? "RangeError"
						: "Error";
	const frame =
		error instanceof Error && typeof error.stack === "string"
			? /blob:[^\s)]+?:(\d{1,6}):(\d{1,6})\b/.exec(error.stack)
			: null;
	return {
		state: "failed",
		phase: error instanceof ControlDefinitionError ? "contract" : phase,
		kind,
		...(frame && Number(frame[1]) && Number(frame[2]) ? { line: Number(frame[1]), column: Number(frame[2]) } : {}),
	};
}

export function sendControlCheck(revision: string | undefined, name: string, check: ControlCheck) {
	if (!revision || isPairedDevice()) return;
	void requestJson("/api/host-modules/workspace", {
		method: "POST",
		body: JSON.stringify({ name, revision, ...check }),
	}).catch(() => {
		// Feedback is optional. A closed or replaced view remains unconfirmed on the host.
	});
}

// A replacement can fail at the shell boundary, outside its own slot. Attribute only its own module frame.
const sources = new Map<string, string>();
export function trackControls(url: string, name: string, signal: AbortSignal) {
	sources.set(url, name);
	signal.addEventListener("abort", () => sources.delete(url), { once: true });
}
export function reportControlCrash(revision: string | undefined, error: unknown) {
	if (!revision || !(error instanceof Error) || typeof error.stack !== "string") return;
	for (const [url, name] of sources) {
		if (!error.stack.includes(`${url}:`)) continue;
		sendControlCheck(revision, name, controlFailure("render", error));
		return;
	}
}
