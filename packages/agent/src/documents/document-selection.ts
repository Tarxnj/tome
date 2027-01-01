import { compareRecordKeys } from "@tome/core/engine";
import { cloneJson, isRecord } from "@tome/kit/json";
import type { DocumentScalar, DocumentSelection, StoredDocument } from "./document-contracts.ts";
import { captureDocumentPage, documentKey } from "./document-records.ts";

function isScalar(value: unknown): value is DocumentScalar {
	return value === null || typeof value === "boolean" || typeof value === "string" || Number.isFinite(value);
}

/** Validate a scalar test once, then reuse it for each candidate row. */
export function documentFilter({
	op,
	values,
}: Pick<DocumentSelection["filters"][number], "op" | "values">): (value: unknown) => boolean {
	const expected = values[0];
	switch (op) {
		case undefined:
		case "notIn": {
			const allowed = new Set(values);
			return (value) => (isScalar(value) && allowed.has(value)) !== (op === "notIn");
		}
		case "isNull":
		case "isNotNull":
			if (values.length !== 0) break;
			return (value) => (value == null) === (op === "isNull");
		case "contains":
		case "startsWith":
		case "endsWith":
			if (values.length !== 1 || typeof expected !== "string") break;
			return (value) =>
				typeof value === "string" && (op === "contains" ? value.includes(expected) : value[op](expected));
		case "lt":
		case "lte":
		case "gt":
		case "gte":
			if (values.length !== 1 || (typeof expected !== "number" && typeof expected !== "string")) break;
			return (value) => {
				if (!isScalar(value) || typeof value !== typeof expected) return false;
				const result = compareDocumentValues(value, expected);
				return op === "lt" ? result < 0 : op === "lte" ? result <= 0 : op === "gt" ? result > 0 : result >= 0;
			};
	}
	throw new TypeError("Invalid document filter operation or arguments");
}

/** Capture the complete filter and cursor before handing the read to an asynchronous driver. */
export function captureDocumentSelection(request: DocumentSelection): DocumentSelection {
	const page = cloneJson(request);
	const { scope, name, limit, keys, filters, order, thenBy, after } = page;
	captureDocumentPage({ scope, name, limit, ...(after && { after: after.key }) });
	if (!Array.isArray(filters) || (keys !== undefined && !Array.isArray(keys)))
		throw new TypeError("Invalid document selection");
	if (keys) for (const key of keys) documentKey({ scope, name, key });
	for (const filter of filters) {
		if (typeof filter.field !== "string" || !Array.isArray(filter.values) || !filter.values.every(isScalar))
			throw new TypeError("Invalid document selection filter");
		if (filter.op !== undefined) documentFilter(filter);
	}
	if (thenBy !== undefined && (!order || !Array.isArray(thenBy))) throw new TypeError("Invalid compound ordering");
	if (order !== undefined) {
		for (const part of [order, ...(thenBy ?? [])]) {
			if (!part || typeof part.field !== "string" || (part.direction !== "asc" && part.direction !== "desc"))
				throw new TypeError("Invalid document ordering");
		}
	}
	if (after !== undefined) {
		if (!after || typeof after.key !== "string" || (order ? !isScalar(after.value) : after.value !== undefined))
			throw new TypeError("Invalid document selection cursor");
		const rest = after.thenValues;
		if (
			(rest !== undefined && (!Array.isArray(rest) || !rest.every(isScalar))) ||
			(rest?.length ?? 0) !== (thenBy?.length ?? 0)
		)
			throw new TypeError("Invalid compound cursor");
	}
	return page;
}

/** Pair each validated field with its own cursor value, in comparison order. */
export function documentOrdering({ order, thenBy, after }: DocumentSelection) {
	return order
		? [order, ...(thenBy ?? [])].map(({ field, direction }, index) => ({
				field,
				direction,
				value: (index ? after?.thenValues?.[index - 1] : after?.value) ?? null,
			}))
		: [];
}

/** Null sorts before booleans, then numbers, then strings in code point order. */
export function documentScalarRank(value: DocumentScalar) {
	return value === null ? 0 : typeof value === "boolean" ? 1 : typeof value === "number" ? 2 : 3;
}
export function compareDocumentValues(left: DocumentScalar, right: DocumentScalar): number {
	if (left === right) return 0;
	if (typeof left !== typeof right) return documentScalarRank(left) - documentScalarRank(right);
	if (typeof left === "string" && typeof right === "string") return compareRecordKeys(left, right);
	if (typeof left === "number" && typeof right === "number") return left < right ? -1 : 1;
	return left === false ? -1 : 1;
}

function field(row: StoredDocument, name: string) {
	return isRecord(row.value) && Object.hasOwn(row.value, name) ? row.value[name] : undefined;
}
export function selectionFor(page: DocumentSelection) {
	const checks = page.filters.map((filter) => ({ name: filter.field, matches: documentFilter(filter) }));
	const order = documentOrdering(page);
	const sorted = (row: StoredDocument, fieldName: string) => {
		const value = field(row, fieldName) ?? null;
		if (!isScalar(value)) throw new TypeError("Invalid document sort field");
		return value;
	};
	function compare(a: StoredDocument, key: string, b?: StoredDocument) {
		for (const item of order) {
			const right = b ? sorted(b, item.field) : item.value;
			const position = compareDocumentValues(sorted(a, item.field), right);
			if (position) return item.direction === "desc" ? -position : position;
		}
		return compareRecordKeys(a.identity.key, key);
	}
	return {
		matches(row: StoredDocument) {
			for (const check of checks) if (!check.matches(field(row, check.name))) return false;
			return !page.after || compare(row, page.after.key) > 0;
		},
		compare: (a: StoredDocument, b: StoredDocument) => compare(a, b.identity.key, b),
	};
}
