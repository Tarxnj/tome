import type { SignalSubscription } from "@tome/core/engine";

export type SuspendReason =
	| { readonly kind: "activity"; readonly name: string; readonly nonCancellable?: boolean }
	| { readonly kind: "sleep"; readonly wakeAt: number; readonly nonCancellable?: boolean }
	| {
			readonly kind: "signal";
			readonly stepKey?: string;
			readonly subscriptions: readonly SignalSubscription[];
			readonly wakeAt?: number;
			readonly nonCancellable?: boolean;
	  }
	| {
			readonly kind: "child";
			readonly targetRunId: string;
			readonly stepKey: string;
			readonly nonCancellable?: boolean;
	  };

export class EngineShutdownError extends Error {
	constructor() {
		super("Engine is shutting down");
		this.name = "EngineShutdownError";
	}
}

export class LeaseLostError extends Error {
	constructor(runId: string) {
		super(`Lease lost for run ${runId}`);
		this.name = "LeaseLostError";
	}
}

export class EngineInfrastructureError extends Error {
	constructor(cause: unknown) {
		super(cause instanceof Error ? cause.message : String(cause), { cause });
		this.name = "EngineInfrastructureError";
	}
}

export class JournaledStepError extends Error {
	readonly code?: string;
	readonly originalName?: string;
	constructor(message: string, code?: string, originalName?: string) {
		super(message);
		this.name = originalName ?? "JournaledStepError";
		if (originalName !== undefined) this.originalName = originalName;
		if (code !== undefined) this.code = code;
	}
}

export function isDatabaseClosedError(error: unknown): boolean {
	if (error === null || typeof error !== "object") return false;
	if ("code" in error && error.code === "ERR_INVALID_STATE") return true;
	if (error instanceof Error && /database is not open/i.test(error.message)) return true;
	return false;
}

export function isRuntimeClosedError(error: unknown): boolean {
	return error instanceof Error && error.name === "RuntimeClosedError";
}
