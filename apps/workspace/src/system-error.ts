/** Node services and subprocesses may reject with either an Error or a plain object. */
export function systemErrorCode(value: unknown): string | undefined {
	if (!value || typeof value !== "object" || !("code" in value)) return undefined;
	return typeof value.code === "string" ? value.code : undefined;
}
