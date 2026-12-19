import { afterEach, describe, expect, it } from "vitest";
import type { Sqlite3Static } from "@sqlite.org/sqlite-wasm";
import { openOpfsSqlite } from "../src/sqlite.ts";

describe("opfs install cancellation", () => {
	const originalLocks = Object.getOwnPropertyDescriptor(globalThis.navigator, "locks");
	const originalSyncHandle = Object.getOwnPropertyDescriptor(globalThis, "FileSystemSyncAccessHandle");

	afterEach(() => {
		if (originalLocks) Object.defineProperty(globalThis.navigator, "locks", originalLocks);
		else delete (globalThis.navigator as { locks?: unknown }).locks;
		if (originalSyncHandle) Object.defineProperty(globalThis, "FileSystemSyncAccessHandle", originalSyncHandle);
		else delete (globalThis as { FileSystemSyncAccessHandle?: unknown }).FileSystemSyncAccessHandle;
	});

	it("aborts cleanly, pauses VFS, and releases the Web Lock if signal aborts during installOpfsSAHPoolVfs", async () => {
		let lockHeld = false;
		let paused = 0;
		let dbConstructed = 0;
		Object.defineProperty(globalThis, "FileSystemSyncAccessHandle", {
			value: function FileSystemSyncAccessHandle() {},
			configurable: true,
		});
		Object.defineProperty(globalThis.navigator, "locks", {
			value: {
				async request(_name: string, _options: unknown, callback: (lock: object) => Promise<void>) {
					lockHeld = true;
					try {
						await callback({});
					} finally {
						lockHeld = false;
					}
				},
			},
			configurable: true,
		});

		const controller = new AbortController();
		const reason = new Error("cancelled during vfs init");
		const sqlite = {
			async installOpfsSAHPoolVfs() {
				controller.abort(reason);
				return {
					async unpauseVfs() {},
					pauseVfs() {
						paused++;
					},
					OpfsSAHPoolDb: class {
						constructor() {
							dbConstructed++;
						}
					},
				};
			},
			capi: { sqlite3_get_autocommit: () => 1 },
		} as unknown as Sqlite3Static;

		await expect(openOpfsSqlite(sqlite, { name: "abort-race", signal: controller.signal })).rejects.toBe(reason);
		expect(dbConstructed).toBe(0);
		expect(paused).toBe(1);
		expect(lockHeld).toBe(false);
	});
});
