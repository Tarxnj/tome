/** Keep a single tool result small when a guide, document or catalog grows. */
export function page<T>(items: readonly T[], start: number, size = 12) {
	const nextStart = start + size;
	return { items: items.slice(start, nextStart), ...(items.length > nextStart && { nextStart }) };
}

export function textPage(source: string, start: number) {
	if (start > source.length || /[\uDC00-\uDFFF]/.test(source.charAt(start)))
		throw new Error("Check the start position.");
	const end = start + 6000;
	const nextStart = /[\uD800-\uDBFF]/.test(source.charAt(end - 1)) ? end - 1 : end;
	return { text: source.slice(start, nextStart), ...(source.length > nextStart && { nextStart }) };
}
