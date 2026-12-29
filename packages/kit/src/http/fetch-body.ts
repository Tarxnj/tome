import { HttpError } from "./resource.ts";

export const hop = new Set([
	"connection",
	"keep-alive",
	"proxy-authenticate",
	"proxy-authorization",
	"te",
	"trailer",
	"transfer-encoding",
	"upgrade",
]);

export async function readBytes({ body, signal }: Pick<Request, "body" | "signal">, limit: number) {
	signal.throwIfAborted();
	const reader = body?.getReader();
	if (!reader) return new Uint8Array();
	const cancel = () => void reader.cancel(signal.reason).catch(() => undefined);
	signal.addEventListener("abort", cancel, { once: true });
	let bytes = new Uint8Array();
	let length = 0;
	try {
		while (true) {
			const fragment = await reader.read();
			signal.throwIfAborted();
			if (fragment.done) break;
			const nextLength = length + fragment.value.byteLength;
			if (nextLength > limit) {
				cancel();
				throw new HttpError(413, "Request payload is too large.");
			}
			if (nextLength > bytes.length) {
				const larger = new Uint8Array(Math.min(limit, Math.max(nextLength, bytes.length * 2)));
				larger.set(bytes);
				bytes = larger;
			}
			// The producer may reuse this view on the next pull.
			bytes.set(fragment.value, length);
			length = nextLength;
		}
	} finally {
		signal.removeEventListener("abort", cancel);
		reader.releaseLock();
	}
	return length === bytes.length ? bytes : bytes.slice(0, length);
}

export function discard(response: Response | undefined, error?: unknown) {
	void response?.body?.cancel(error).catch(() => undefined);
}
export function protectedResponse(
	response: Response,
	extra?: Headers,
	head = false,
	additions: readonly (Headers | undefined)[] = [],
) {
	const headers = new Headers(response.headers);
	for (const fields of additions) {
		if (!fields) continue;
		for (const [name, value] of fields) {
			if (hop.has(name) || name === "content-length") continue;
			if (name === "set-cookie" || name === "vary") headers.append(name, value);
			else headers.set(name, value);
		}
	}
	headers.set("x-content-type-options", "nosniff");
	headers.set("referrer-policy", "no-referrer");
	headers.set("x-frame-options", "DENY");
	if (!headers.has("cache-control")) headers.set("cache-control", "no-store");
	// Routes cannot widen the admission policy through response headers.
	if (extra) for (const name of [...headers.keys()]) if (name.startsWith("access-control-")) headers.delete(name);
	for (const [name, value] of extra ?? []) {
		if (name === "vary") {
			const fields = new Set(
				(headers.get("vary") ?? "")
					.split(",")
					.map((field) => field.trim())
					.filter(Boolean),
			);
			fields.add(value);
			headers.set(name, [...fields].join(", "));
		} else headers.set(name, value);
	}
	if (head) discard(response);
	return new Response(head ? null : response.body, {
		status: response.status,
		statusText: response.statusText,
		headers,
	});
}
