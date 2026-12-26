import { isRecord } from "@tome/spine/json";
/** The engine is stopping and work must be released for recovery. */
export class EngineShutdownError extends Error {
	constructor() {
		super("Engine is shutting down");
		this.name = "EngineShutdownError";
	}
}

/** A different worker owns the run. */
export class LeaseLostError extends Error {
	constructor(runId: string) {
		super(`Lease lost for run ${runId}`);
		this.name = "LeaseLostError";
	}
}

/** Stable error details available when a recorded step fails. */
export class JournaledStepError extends Error {
	readonly code?: string;
	readonly originalName?: string;

	/** Restore optional error fields only when their stored type matches. */
	static restore(value: unknown): JournaledStepError {
		const fields = isRecord(value) ? value : {};
		return new JournaledStepError(
			typeof fields.message === "string" ? fields.message : "Step failed",
			typeof fields.code === "string" ? fields.code : undefined,
			typeof fields.name === "string" ? fields.name : undefined,
		);
	}
	constructor(message: string, code?: string, originalName?: string) {
		super(message);
		this.name = originalName ?? "JournaledStepError";
		if (originalName !== undefined) this.originalName = originalName;
		if (code !== undefined) this.code = code;
	}
}

/** Extract the portable fields of an activity or workflow failure. */
export function extractErrorMeta(error: unknown): {
	readonly message: string;
	readonly name?: string;
	readonly code?: string;
} {
	let message = "Unprintable workflow error";
	try {
		const detail = error instanceof Error ? error.message : error;
		message = String(detail);
		const name = error instanceof Error ? error.name : undefined;
		const code = isRecord(error) ? error.code : undefined;
		return {
			message,
			...(typeof name === "string" && name && name !== "Error" ? { name } : {}),
			...(typeof code === "string" ? { code } : {}),
		};
	} catch {
		// A throwing conversion or accessor must not prevent recording the failure.
		return { message };
	}
}
