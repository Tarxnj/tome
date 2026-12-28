import type { JsonObject } from "../json-types.ts";

export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isJsonObject(value: unknown): value is JsonObject {
	if (!isRecord(value)) return false;
	const pending: ({ enter: unknown } | { leave: object })[] = [{ enter: value }];
	const status = new WeakMap<object, "checking" | "valid">();
	for (let visit = pending.pop(); visit; visit = pending.pop()) {
		if ("leave" in visit) {
			status.set(visit.leave, "valid");
			continue;
		}
		const item = visit.enter;
		if (item === null || typeof item === "boolean" || typeof item === "string" || Number.isFinite(item)) continue;
		if (typeof item !== "object") return false;
		const prior = status.get(item);
		if (prior === "checking") return false;
		if (prior === "valid") continue;
		status.set(item, "checking");
		pending.push({ leave: item });
		for (const child of Array.isArray(item) ? item : Object.values(item)) pending.push({ enter: child });
	}
	return true;
}
