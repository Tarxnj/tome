/** In Unicode mode paired surrogates are a single code point outside this range. */
export function sanitizeSurrogates(text: string): string {
	return text.isWellFormed() ? text : text.replace(/[\uD800-\uDFFF]/gu, "");
}
