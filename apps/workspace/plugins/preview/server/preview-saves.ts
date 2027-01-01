import { join } from "node:path";
import { raceWithAbort } from "@tome/kit/platform";
import type { ExecutionEnv } from "@tome/environments";

export type SettleWrite = (path: string, since: number) => Promise<void>;

// Vite coalesces events for 50 ms from when its watcher processes them, which can
// be much later than the write. Allow 15 ms of scheduling margin after the request.
const quietMs = 65;
const maxWaitMs = 500;

export function previewWrites(
	write: ExecutionEnv["writeFile"],
	current: () => SettleWrite | undefined,
): ExecutionEnv["writeFile"] {
	const recent = new Map<string, number>();
	return async (path, content, context) => {
		const settle = current();
		if (!settle) return write(path, content, context);
		const previous = recent.get(path);
		if (previous !== undefined) await raceWithAbort(settle(path, previous), context.abortSignal);
		const started = Date.now();
		const result = await write(path, content, context);
		if (result.ok) {
			recent.set(path, started);
			setTimeout(() => {
				if (recent.get(path) === started) recent.delete(path);
			}, maxWaitMs + quietMs).unref();
		}
		return result;
	};
}

export function previewReloads() {
	const viewers = new Set<SettleWrite>();
	return {
		async settleWrite(path: string, since: number) {
			await Promise.all([...viewers].map((settle) => settle(path, since)));
		},
		watch(root: string) {
			const requests = new Map<string, number>();
			const listeners = new Set<(path?: string) => void>();
			const settle: SettleWrite = async (path, since) => {
				const seen = requests.get(path);
				if (seen === undefined) return;
				const remaining = Math.min(maxWaitMs, since + maxWaitMs - Date.now());
				if (remaining > 0 && seen < since) {
					await new Promise<void>((resolve) => {
						const finish = (file?: string) => {
							if (file !== undefined && file !== path) return;
							listeners.delete(finish);
							clearTimeout(deadline);
							resolve();
						};
						const deadline = setTimeout(finish, remaining);
						listeners.add(finish);
					});
				}
				const last = requests.get(path);
				if (last === undefined || last < since) return;
				const wait = last + quietMs - Date.now();
				if (wait > 0) await new Promise<void>((done) => setTimeout(done, Math.min(wait, quietMs)));
			};
			viewers.add(settle);
			return {
				request(pathname: string) {
					let file: string;
					try {
						const decoded = decodeURIComponent(pathname);
						if (decoded.includes("\0") || decoded.includes("\\") || decoded.split("/").includes("..")) return;
						file = join(root, decoded === "/" ? "index.html" : decoded);
					} catch {
						return;
					}
					requests.delete(file);
					requests.set(file, Date.now());
					// Keep recent assets only. A page can generate unlimited URLs.
					if (requests.size > 512) {
						for (const oldest of requests.keys()) {
							requests.delete(oldest);
							break;
						}
					}
					for (const listener of listeners) listener(file);
				},
				close() {
					viewers.delete(settle);
					requests.clear();
					for (const listener of listeners) listener();
				},
			};
		},
	};
}
