import { copyJson } from "../json.ts";

export function immutable<T>(value: T): T {
	// Validate before structuredClone can erase a class prototype or preserve mutable built-ins.
	copyJson(value, { omitUndefinedProperties: true });
	const copy = structuredClone(value);
	const freeze = (item: unknown) => {
		if (item === null || typeof item !== "object" || Object.isFrozen(item)) return;
		for (const child of Object.values(item)) freeze(child);
		Object.freeze(item);
	};
	freeze(copy);
	return copy;
}
