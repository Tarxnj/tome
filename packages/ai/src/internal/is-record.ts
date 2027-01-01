import type { JsonObject, JsonValue } from "../json-types.ts";

export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isJsonObject(value: unknown): value is JsonObject {
	return isRecord(value) && isJsonValue(value);
}

export function isJsonValue(value: unknown): value is JsonValue {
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
		const array = Array.isArray(item);
		const proto = Object.getPrototypeOf(item);
		if (!array && proto !== null && proto !== Object.prototype) return false;
		const keys = Object.keys(item);
		if (array && keys.length !== item.length) return false;
		for (const [index, key] of keys.entries()) {
			if (array && key !== String(index)) return false;
			const field = Object.getOwnPropertyDescriptor(item, key);
			if (!field || !Object.hasOwn(field, "value")) return false;
			pending.push({ enter: field.value });
		}
	}
	return true;
}
