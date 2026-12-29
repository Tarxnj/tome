import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";

export function releaseChecksums(directory: string) {
	const checksums: string[] = [];
	for (const entry of readdirSync(directory, { recursive: true, withFileTypes: true })) {
		if (entry.isDirectory()) continue;
		const file = join(entry.parentPath, entry.name);
		const name = relative(directory, file).split(sep).join("/");
		if (!entry.isFile()) throw new Error(`Expected a regular release file: ${name}`);
		checksums.push(`${createHash("sha256").update(readFileSync(file)).digest("hex")}  ${name}`);
	}
	return checksums.sort();
}
