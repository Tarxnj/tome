import { accessSync, constants, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";

export function executable(path: string) {
	try {
		if (!statSync(path, { throwIfNoEntry: false })?.isFile()) return false;
		accessSync(path, constants.X_OK);
		return true;
	} catch {
		return false;
	}
}

export function findOnPath(
	names: readonly string[],
	env: NodeJS.ProcessEnv = process.env,
	platform = process.platform,
): string | null {
	const windows = platform === "win32";
	const directories = (env.PATH ?? "").split(windows ? ";" : ":").filter(isAbsolute);
	for (const name of names)
		for (const dir of directories) {
			const path = join(dir, name);
			if (executable(path)) return path;
		}
	return null;
}
