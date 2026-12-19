export type Result<TValue, TError> = { ok: true; value: TValue } | { ok: false; error: TError };
export const ok = <TValue, TError>(value: TValue): Result<TValue, TError> => ({ ok: true, value });
export const err = <TValue, TError>(error: TError): Result<TValue, TError> => ({ ok: false, error });
export function getOrThrow<TValue, TError>(result: Result<TValue, TError>): TValue {
	if (result.ok) return result.value;
	throw result.error;
}
export function getOrUndefined<TValue extends object, TError>(result: Result<TValue, TError>): TValue | undefined {
	return result.ok ? result.value : undefined;
}
export function toError(value: unknown): Error {
	if (value instanceof Error) return value;
	if (typeof value === "string") return new Error(value);
	try {
		return new Error(JSON.stringify(value) ?? String(value));
	} catch {
		try {
			return new Error(String(value));
		} catch {
			return new Error("[unserializable thrown value]");
		}
	}
}
