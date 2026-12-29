export function errorMessage(error: unknown): string {
	try {
		return String(error instanceof Error ? error.message : error);
	} catch {
		return "Unknown error.";
	}
}

export function warn(message: string) {
	if (typeof globalThis.process?.emitWarning === "function") process.emitWarning(message);
	else console.warn(message);
}
