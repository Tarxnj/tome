export class LeaseLostError extends Error {
	constructor(runId: string) {
		super(`Lost lease for run ${runId}`);
		this.name = "LeaseLostError";
	}
}

export class EngineShutdownError extends Error {
	constructor() {
		super("Engine is shutting down");
		this.name = "EngineShutdownError";
	}
}

export class JournaledStepError extends Error {
	readonly code?: string;
	constructor(message: string, code?: string) {
		super(message);
		this.name = "JournaledStepError";
		if (code !== undefined) this.code = code;
	}
}
