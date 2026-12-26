import { extractErrorMeta, type SignalSubscription } from "@tome/core/engine";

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

export class EngineInfrastructureError extends Error {
	constructor(cause: unknown) {
		super(extractErrorMeta(cause).message, { cause });
		this.name = "EngineInfrastructureError";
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
