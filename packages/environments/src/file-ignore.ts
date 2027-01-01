import ignore from "ignore";

/** Git-style filename filters. Child rules apply only to descendants of their folder. */
export class FileIgnoreRules {
	readonly #caseSensitive: boolean;
	readonly #rules: { prefix: string; matcher: ReturnType<typeof ignore> }[] = [];

	/** Match the environment's path case policy. Paths are case-sensitive by default. */
	constructor(options: { caseSensitive?: boolean } = {}) {
		this.#caseSensitive = options.caseSensitive ?? true;
	}

	/** Return an independent child filter. Paths use forward slashes relative to the same root. */
	extend(patterns: string, folder = ""): FileIgnoreRules {
		const child = new FileIgnoreRules({ caseSensitive: this.#caseSensitive });
		const prefix = folder && !folder.endsWith("/") ? `${folder}/` : folder;
		child.#rules.push(
			{ prefix, matcher: ignore({ ignoreCase: !this.#caseSensitive }).add(patterns) },
			...this.#rules,
		);
		return child;
	}

	ignores(path: string, directory = false): boolean {
		for (const { prefix, matcher } of this.#rules) {
			if (
				!path.startsWith(prefix) &&
				(this.#caseSensitive || path.slice(0, prefix.length).toLowerCase() !== prefix.toLowerCase())
			)
				continue;
			const match = matcher.test(path.slice(prefix.length) + (directory ? "/" : ""));
			if (match.ignored || match.unignored) return match.ignored;
		}
		return false;
	}
}
