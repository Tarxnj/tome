import { compareRecordKeys } from "@tome/core/engine";
import { cloneJson, isRecord } from "@tome/kit/json";
import type { DocumentScalar, DocumentSelection, StoredDocument } from "./document-contracts.ts";
import { captureDocumentPage, documentKey } from "./document-records.ts";

function isScalar(value: unknown): value is DocumentScalar {
	return value === null || typeof value === "boolean" || typeof value === "string" || Number.isFinite(value);
}

/** Capture the complete filter and cursor before handing the read to an asynchronous driver. */
export function captureDocumentSelection(request: DocumentSelection): DocumentSelection {
	const page = cloneJson(request);
	const { scope, name, limit, keys, filters, order, after } = page;
	captureDocumentPage({ scope, name, limit, ...(after && { after: after.key }) });
	if (!Array.isArray(filters) || (keys !== undefined && !Array.isArray(keys)))
		throw new TypeError("Invalid document selection");
	if (keys) for (const key of keys) documentKey({ scope, name, key });
	for (const filter of filters) {
		if (typeof filter.field !== "string" || !Array.isArray(filter.values) || !filter.values.every(isScalar))
			throw new TypeError("Invalid document selection filter");
	}
	if (
		order !== undefined &&
		(!order || typeof order.field !== "string" || (order.direction !== "asc" && order.direction !== "desc"))
	)
		throw new TypeError("Invalid document ordering");
	if (
		after !== undefined &&
		(!after || typeof after.key !== "string" || (order ? !isScalar(after.value) : after.value !== undefined))
	)
		throw new TypeError("Invalid document selection cursor");
	return page;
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
export function selectionFor({ filters, order, after }: DocumentSelection) {
	const checks = filters.map(({ field, values }) => ({ field, allowed: new Set(values) }));
	const sorted = (row: StoredDocument) => {
		const value = order ? (field(row, order.field) ?? null) : null;
		if (!isScalar(value)) throw new TypeError("Invalid document sort field");
		return value;
	};
	const direction = order?.direction === "desc" ? -1 : 1;
	return {
		matches(row: StoredDocument) {
			for (const { field: name, allowed } of checks) {
				const value = field(row, name);
				if (!isScalar(value) || !allowed.has(value)) return false;
			}
			if (!after) return true;
			const position = compareDocumentValues(sorted(row), after.value ?? null) * direction;
			return position > 0 || (position === 0 && compareRecordKeys(row.identity.key, after.key) > 0);
		},
		compare(a: StoredDocument, b: StoredDocument) {
			return (
				compareDocumentValues(sorted(a), sorted(b)) * direction || compareRecordKeys(a.identity.key, b.identity.key)
			);
		},
	};
}
