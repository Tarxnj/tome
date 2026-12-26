import { isRecord } from "../../internal/is-record.ts";
export function oauthRequestSignal(signal: AbortSignal): AbortSignal {
	return AbortSignal.any([AbortSignal.timeout(30000), signal]);
}
export async function deviceForm(url: string, fields: Record<string, string>, signal: AbortSignal): Promise<Response> {
	return fetch(url, {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
		body: new URLSearchParams(fields).toString(),
		signal: oauthRequestSignal(signal),
	});
}
export async function oauthJson(response: Response): Promise<Record<string, unknown> | null> {
	try {
		const value: unknown = await response.json();
		return isRecord(value) ? value : null;
	} catch {
		return null;
	}
}
export function trustedOAuthUrl(value: unknown): string | null {
	if (typeof value !== "string" || !value) return null;
	try {
		const url = new URL(value);
		return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
	} catch {
		return null;
	}
}
export function positiveOAuthNumber(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

const knownErrors = new Set([
	"access_denied",
	"authorization_denied",
	"authorization_pending",
	"bad_verification_code",
	"denied",
	"device_flow_disabled",
	"deviceauth_authorization_pending",
	"expired_token",
	"invalid_client",
	"invalid_grant",
	"invalid_request",
	"invalid_scope",
	"invalid_token",
	"rate_limit_exceeded",
	"refresh_token_reused",
	"server_error",
	"slow_down",
	"temporarily_unavailable",
	"unauthorized_client",
	"unsupported_grant_type",
]);
// Some authorization servers echo credentials in the error text, including on failed refresh.
export function oauthErrorCode(error: unknown): string | undefined {
	const code = isRecord(error) ? error.code : error;
	return typeof code === "string" && knownErrors.has(code) ? code : undefined;
}
export function oauthErrorDetail(body: unknown): string {
	const code = isRecord(body) ? oauthErrorCode(body.error) : undefined;
	return code ? `: ${code}` : "";
}
