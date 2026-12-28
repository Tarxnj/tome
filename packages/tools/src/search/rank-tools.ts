export type SearchDocument = { readonly name: string; readonly text: string; readonly namespaceText?: string };
const stopWords = new Set("a an and are as at be by for from in is it of on or that the this to with".split(" "));
const words = new Intl.Segmenter(undefined, { granularity: "word" });

function tokenize(text: string): string[] {
	const normalized = text
		.normalize("NFC")
		.replace(/([a-z0-9])([A-Z])/g, "$1 $2")
		.replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
		.toLowerCase()
		.replace(/[^\p{L}\p{M}\p{N}]+/gu, " ");
	const terms = (
		/^[a-z0-9 ]*$/.test(normalized)
			? normalized.split(" ")
			: Array.from(words.segment(normalized), (part) => (part.isWordLike ? part.segment : ""))
	).filter((term) => term !== "" && !stopWords.has(term));
	return terms.map((term) => {
		if (!/^[a-z0-9]+$/.test(term)) return term;
		if (term.length > 4 && term.endsWith("ies")) return `${term.slice(0, -3)}y`;
		if (term.length > 4 && /(?:ches|shes|sses|xes|zes)$/.test(term)) return term.slice(0, -2);
		return term.length > 3 && term.endsWith("s") && !term.endsWith("ss") ? term.slice(0, -1) : term;
	});
}

function nameKey(name: string) {
	return name
		.trim()
		.normalize("NFC")
		.toLowerCase()
		.replace(/[^\p{L}\p{M}\p{N}_$]/gu, "_");
}

export function rankDocuments(query: string, documents: readonly SearchDocument[], limit: number): string[] {
	return rankedDocuments(query, documents, limit).map(({ name }) => name);
}

export function rankedDocuments<T extends SearchDocument>(query: string, documents: readonly T[], limit: number): T[] {
	const literal = query.trim();
	if (!documents.length || limit <= 0 || !/[\p{L}\p{N}]/u.test(literal)) return [];
	if (limit === 1) {
		const exactMatch = documents.find(({ name }) => name === literal);
		if (exactMatch) return [exactMatch];
	}
	const terms = [...new Set(tokenize(query))];
	const exact = nameKey(literal);
	const rows = documents.map((document) => {
		const separator = document.name.lastIndexOf("__");
		const tokens = tokenize(document.text),
			counts = new Map<string, number>();
		for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1);
		return {
			counts,
			length: tokens.length,
			document,
			name: new Set(tokenize(document.name)),
			local: tokenize(separator < 0 ? document.name : document.name.slice(separator + 2)),
			namespace: new Set(tokenize(document.namespaceText ?? "")),
		};
	});
	const average = rows.reduce((sum, row) => sum + row.length, 0) / rows.length || 1;
	const weights = terms.map((term) => {
		const frequency = rows.reduce(
			(sum, row) => sum + Number(row.counts.has(term) || row.name.has(term) || row.namespace.has(term)),
			0,
		);
		return { term, importance: Math.log(1 + (rows.length - frequency + 0.5) / (frequency + 0.5)) };
	});
	const bonus = weights.reduce((sum, { importance }) => sum + importance, 0);
	return rows
		.map((row) => {
			let score = 0,
				covered = 0;
			for (const { term, importance } of weights) {
				const count = row.counts.get(term) ?? 0;
				const weight =
					(row.name.has(term) ? 3 : 0) +
					(row.namespace.has(term) ? 0.5 : 0) +
					(count * 2.2) / (count + 1.2 * (0.25 + (0.75 * row.length) / average));
				if (weight > 0) covered++;
				score += importance * weight;
			}
			const { name } = row.document;
			const key = nameKey(name);
			return {
				document: row.document,
				score:
					score > 0 && row.local.length && row.local.every((term) => terms.includes(term)) ? score + bonus : score,
				covered,
				exact: name === literal ? 3 : key === exact ? 2 : key.endsWith(`__${exact}`) ? 1 : 0,
			};
		})
		.filter((item) => item.exact || item.score > 0)
		.sort((a, b) => b.exact - a.exact || b.covered - a.covered || b.score - a.score)
		.slice(0, limit)
		.map((item) => item.document);
}
