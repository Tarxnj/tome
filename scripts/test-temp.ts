import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";

// Browser profiles and Unix socket names share the path limit.
export function socketTempDir(parent = tmpdir()) {
	const path = realpathSync(parent);
	return process.platform !== "win32" && Buffer.byteLength(path) > 55 ? realpathSync("/tmp") : path;
}
