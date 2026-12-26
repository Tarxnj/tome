import { notifyObserver } from "@tome/spine/observer";
import { mcpTimeout } from "./mcp-messages.ts";

export type McpProgress = {
	readonly progress: number;
	readonly total?: number;
	readonly message?: string;
};

export type McpRequestOptions = {
	readonly signal?: AbortSignal;
	/** Hard limit across the exchange, including local input handlers. Zero disables it. */
	readonly timeoutMs?: number;
	/** Optional limit between advances in a server request. Each round gets its own idle clock. */
	readonly idleTimeoutMs?: number;
	readonly onProgress?: (event: McpProgress) => void;
};

function alarm(ms: number, expired: (ms: number) => void) {
	if (!ms) return;
	const handle = setTimeout(() => expired(ms), ms);
	handle.unref?.();
	return handle;
}

export function watchRequest(
	options: McpRequestOptions | undefined,
	timeoutMs: number,
	expired: (ms: number) => void,
	onError?: (error: unknown) => void,
) {
	const idle = mcpTimeout(options?.idleTimeoutMs ?? 0);
	const maximum = alarm(timeoutMs, expired);
	let timer = alarm(idle, expired);
	let last = -1;
	const receive = ({ progress, total, message }: Record<string, unknown>) => {
		if (typeof progress !== "number" || !Number.isFinite(progress) || progress < 0 || progress <= last) return;
		if (total !== undefined && (typeof total !== "number" || !Number.isFinite(total) || total < progress)) return;
		if (message !== undefined && typeof message !== "string") return;
		last = progress;
		clearTimeout(timer);
		timer = alarm(idle, expired);
		notifyObserver(
			() =>
				options?.onProgress?.({
					progress,
					...(total !== undefined && { total }),
					...(message !== undefined && { message }),
				}),
			onError,
		);
	};
	return {
		progress: idle || options?.onProgress ? receive : undefined,
		close: () => {
			clearTimeout(maximum);
			clearTimeout(timer);
		},
	};
}

/** Format one line at a time for a tool's live output. Limit bursts to ten lines a second. */
export function mcpProgressWriter(write: (line: string) => void) {
	let last = -Infinity;
	return ({ progress, total, message }: McpProgress) => {
		const now = performance.now();
		if (now - last < 100) return;
		last = now;
		const detail = message?.slice(0, 512).replace(/\s+/g, " ").trim();
		const value = total === undefined ? String(progress) : `${progress} / ${total}`;
		write(detail ? `${value} · ${detail}\n` : `${value}\n`);
	};
}
