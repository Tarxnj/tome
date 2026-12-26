const ENGINE_CONTROL_ERROR_NAMES = new Set([
	"LeaseLostError",
	"EngineShutdownError",
	"EngineInfrastructureError",
	"ReplayYield",
]);

export function isEngineControlError(error: unknown): error is Error {
	return error instanceof Error && ENGINE_CONTROL_ERROR_NAMES.has(error.name);
}

export function isEngineInterruption(error: unknown): error is Error {
	return isEngineControlError(error) || (error instanceof Error && error.name === "RuntimeClosedError");
}
