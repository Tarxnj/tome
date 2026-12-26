import { formatThrownValue } from "./diagnostics.ts";
import { ownedSlice } from "./text.ts";

export const MAX_PROVIDER_ERROR_BODY_CHARS = 4000;
export interface NormalizedProviderError {
	status?: number;
	body?: string | undefined;
	message: string;
	messageCarriesBody: boolean;
}
function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}
function isPlainObject(value: unknown): value is Record<string, unknown> {
	if (!isObject(value)) return false;
	const prototype = Object.getPrototypeOf(value);
	return (prototype === Object.prototype || prototype === null) && Object.keys(value).length > 0;
}
export function safeJsonStringify(value: unknown): string {
	try {
		return JSON.stringify(value) ?? formatThrownValue(value);
	} catch {
		return formatThrownValue(value);
	}
}
export function truncateErrorText(text: string, maxChars: number): string {
	return text.length <= maxChars
		? text
		: `${ownedSlice(text, 0, maxChars)}... [truncated ${text.length - maxChars} chars]`;
}
export function withCauseDetail(error: Error): string {
	let leaf = error;
	let cause: unknown = error.cause;
	for (let remaining = 5; remaining > 0 && cause instanceof Error; remaining--) {
		leaf = cause;
		cause = leaf.cause;
	}
	if (leaf === error) return error.message;
	let detail = (leaf.message || leaf.name).trim();
	const code = "code" in leaf ? leaf.code : undefined;
	if ((typeof code === "string" || typeof code === "number") && !detail.includes(String(code)))
		detail = detail ? `${detail} (${code})` : String(code);
	if (!detail || error.message.includes(detail)) return error.message;
	return error.message ? `${error.message}: ${detail}` : detail;
}
export function normalizeProviderError(error: unknown): NormalizedProviderError {
	try {
		return readProviderError(error);
	} catch {
		return { message: formatThrownValue(error), messageCarriesBody: false };
	}
}
function readProviderError(error: unknown): NormalizedProviderError {
	if (!(error instanceof Error) || !isObject(error))
		return { message: safeJsonStringify(error), messageCarriesBody: false };
	const fields = error;
	const metadata = isObject(fields.$metadata) ? fields.$metadata : undefined;
	const response = isObject(fields.$response) ? fields.$response : undefined;
	let status: number | undefined;
	if (typeof fields.statusCode === "number") status = fields.statusCode;
	else if (typeof fields.status === "number") status = fields.status;
	else if (typeof metadata?.httpStatusCode === "number") status = metadata.httpStatusCode;
	else if (typeof response?.statusCode === "number") status = response.statusCode;
	let raw: string | undefined;
	if (typeof fields.body === "string") raw = fields.body;
	else if (isPlainObject(fields.error)) raw = safeJsonStringify(fields.error);
	else {
		const responseBody = response?.body;
		if (typeof responseBody === "string") raw = responseBody;
		else if (
			!(isObject(responseBody) && "pipe" in responseBody && typeof responseBody.pipe === "function") &&
			isPlainObject(responseBody)
		)
			raw = safeJsonStringify(responseBody);
	}
	const body = raw?.trim() ? truncateErrorText(raw.trim(), MAX_PROVIDER_ERROR_BODY_CHARS) : undefined;
	const messageCarriesBody = body === undefined || error.message.includes(body);
	return {
		...(status !== undefined && { status }),
		body,
		message: status === undefined && body === undefined ? withCauseDetail(error) : error.message,
		messageCarriesBody,
	};
}
export function formatProviderError(error: NormalizedProviderError, prefix?: string): string {
	if (error.messageCarriesBody || error.status === undefined || error.body === undefined) {
		return prefix !== undefined && error.status !== undefined
			? `${prefix} (${error.status}): ${error.message}`
			: error.message;
	}
	return prefix === undefined ? `${error.status}: ${error.body}` : `${prefix} (${error.status}): ${error.body}`;
}
