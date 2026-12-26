/** Attachments and file mentions share the same model input budget per file. */
export function fileExcerpt(source: string) {
	const text = source.slice(0, 12_000).replace(/[\uD800-\uDBFF]$/, "");
	return { text, truncated: source.length > text.length };
}
