import { clearSessionToken, ensureSessionToken } from "./session-token.js";

export async function downloadAuditCsv(): Promise<void> {
	await downloadAuthenticatedFile("/api/audit/export.csv", "tome-activity.csv");
}

export async function fetchDownload(path: string, signal?: AbortSignal) {
	const token = await ensureSessionToken();
	const headers = new Headers();
	if (token) headers.set("x-tome-token", token);
	const res = await fetch(path, { headers, credentials: "same-origin", signal: signal ?? null });
	if (!res.ok) {
		if (res.status === 401) clearSessionToken();
		throw new Error(`Download failed (${res.status})`);
	}
	return res;
}

export async function fetchFile(path: string, fallbackFilename: string) {
	const res = await fetchDownload(path);
	const disposition = res.headers.get("content-disposition") ?? "";
	const match = disposition.match(/filename="([^"]+)"/);
	const extended = disposition.match(/filename\*=UTF-8''([^;]+)/i);
	const filename = extended?.[1] ? decodeURIComponent(extended[1]) : match?.[1] || fallbackFilename;
	return { blob: await res.blob(), filename };
}

export async function downloadAuthenticatedFile(path: string, fallbackFilename: string) {
	const { blob, filename } = await fetchFile(path, fallbackFilename);
	downloadBlob(blob, filename);
}

export function downloadBlob(blob: Blob, filename: string) {
	const url = URL.createObjectURL(blob);
	const a = document.createElement("a");
	a.href = url;
	a.download = filename;
	a.target = "_blank";
	a.rel = "noopener noreferrer";
	document.body.appendChild(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}
