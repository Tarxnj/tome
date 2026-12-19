import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Start a disposable loopback service. Restrict authorized requests to this fixture's origin. */
export async function createHostFixture<Host extends { url: string; close(): Promise<void> | void }>(
	start: (options: { host: "127.0.0.1"; port: 0; dataDir: string }) => Promise<Host>,
	authorize?: (host: Host, headers: Headers) => void,
) {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-host-"));
	const cleanup = () => rm(dataDir, { recursive: true, force: true });
	try {
		const host = await start({ host: "127.0.0.1", port: 0, dataDir });
		let closing: Promise<void> | undefined;
		function local(path: string) {
			const url = new URL(path, host.url);
			if (url.origin !== new URL(host.url).origin || url.hostname !== "127.0.0.1")
				throw new Error("Expected a path on the test host.");
			return url.href;
		}
		return {
			host,
			local,
			request(path: string, init: RequestInit = {}) {
				const url = local(path);
				const headers = new Headers(init.headers);
				authorize?.(host, headers);
				return fetch(url, { ...init, headers, redirect: "manual" });
			},
			dispose() {
				closing ??= Promise.resolve()
					.then(() => host.close())
					.finally(cleanup);
				return closing;
			},
		};
	} catch (error) {
		await cleanup();
		throw error;
	}
}
