import { lstat, readFile } from "node:fs/promises";
import ignore from "ignore";

export type IgnoreRule = { base: string; matcher: ReturnType<typeof ignore> };

export async function loadIgnoreRules(
	rules: readonly IgnoreRule[],
	file: string,
	base: string,
): Promise<readonly IgnoreRule[]> {
	try {
		if (!(await lstat(file)).isFile()) return rules;
		const content = await readFile(file, "utf8");
		return [{ base, matcher: ignore().add(content) }, ...rules];
	} catch (error) {
		if (error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR"))
			return rules;
		throw error;
	}
}

export function isIgnored(rules: readonly IgnoreRule[], path: string, directory: boolean) {
	for (const rule of rules) {
		const match = rule.matcher.test(path.slice(rule.base.length) + (directory ? "/" : ""));
		if (match.ignored || match.unignored) return match.ignored;
	}
	return false;
}
