function readToken(payload: unknown): string | undefined {
	if (payload && typeof payload === "object" && "token" in payload && typeof payload.token === "string")
		return payload.token;
	return undefined;
}

let cachedToken: string | null = null;
let sessionPromise: Promise<string> | null = null;
let metaTokenInvalidated = false;

function cachedSessionToken(): string {
	if (cachedToken) return cachedToken;
	if (!metaTokenInvalidated) {
		const meta = document.querySelector<HTMLMetaElement>('meta[name="tome-token"]');
		if (meta?.content) {
			cachedToken = meta.content;
			return cachedToken;
		}
	}
	return "";
}

export function isPairedDevice(): boolean {
	return Boolean(document.querySelector('meta[name="tome-device"]'));
}

export function clearSessionToken() {
	cachedToken = null;
	sessionPromise = null;
	metaTokenInvalidated = true;
}

/** Share one lookup between desktop requests. Paired clients authenticate with their device cookie. */
export async function ensureSessionToken(refresh = false): Promise<string> {
	if (isPairedDevice()) return "";
	if (refresh && (cachedToken || !sessionPromise)) clearSessionToken();
	const sync = cachedSessionToken();
	if (sync) return sync;
	if (!sessionPromise) {
		const servedApp = document.querySelector('meta[name="tome-token"]') !== null;
		const pending = fetch(servedApp ? "/" : "/api/session", {
			credentials: "same-origin",
			mode: "same-origin",
			redirect: "error",
			cache: "no-store",
			signal: AbortSignal.timeout(5000),
		})
			.then(async (res) => {
				if (!res.ok) return "";
				const token = servedApp
					? new DOMParser()
							.parseFromString(await res.text(), "text/html")
							.querySelector<HTMLMetaElement>('meta[name="tome-token"]')?.content
					: readToken(await res.json());
				if (token && pending === sessionPromise) {
					cachedToken = token;
					metaTokenInvalidated = false;
				}
				return cachedToken ?? "";
			})
			.catch(() => "")
			.then((token) => {
				if (!token && sessionPromise === pending) {
					sessionPromise = null;
				}
				return token;
			});
		sessionPromise = pending;
	}
	return sessionPromise;
}
