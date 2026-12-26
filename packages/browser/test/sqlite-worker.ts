import initSqlite from "@sqlite.org/sqlite-wasm";
import { vi } from "vitest";

export async function worker() {
	const sqlite = await initSqlite();
	let held = false;
	vi.stubGlobal("FileSystemSyncAccessHandle", class {});
	vi.stubGlobal("navigator", {
		locks: {
			async request(
				name: string,
				options: { ifAvailable?: boolean },
				callback: (lock: { name: string } | null) => Promise<void>,
			) {
				if (held && options.ifAvailable) return callback(null);
				held = true;
				try {
					await callback({ name });
				} finally {
					held = false;
				}
			},
		},
	});
	const pool = {
		OpfsSAHPoolDb: class extends sqlite.oo1.DB {
			constructor() {
				super(":memory:");
			}
		},
		unpauseVfs: vi.fn(async () => {}),
		pauseVfs: vi.fn<() => void>(),
	};
	const install = vi.fn(async () => pool);
	return { sqlite: Object.assign(sqlite, { installOpfsSAHPoolVfs: install }), pool, install, held: () => held };
}
