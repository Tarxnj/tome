function stringifyError(error: unknown): string {
	try {
		return String(error);
	} catch {
		try {
			return Object.prototype.toString.call(error);
		} catch {
			return "[unprintable error]";
		}
	}
}
function renderError(error: unknown, includeName: boolean): string {
	try {
		if (error instanceof Error) return includeName ? `${error.name}: ${error.message}` : error.message;
	} catch {
		return stringifyError(error);
	}
	return stringifyError(error);
}
export function errorMessage(error: unknown): string {
	return renderError(error, false);
}
export function describeError(error: unknown): string {
	return renderError(error, true);
}
export function scriptException(error: { name: string; message: string; stack?: string | undefined }): string {
	const title = error.message ? `${error.name}: ${error.message}` : error.name;
	const stack = error.stack?.trimEnd();
	return JSON.stringify({ name: error.name, message: error.message, stack: stack ? `${title}\n${stack}` : title });
}
