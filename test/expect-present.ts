/** Fail the test at the missing fixture rather than at a later property access. */
export function assertPresent<T>(value: T): asserts value is NonNullable<T> {
	if (value == null) throw new Error(`Expected a value, received ${String(value)}`);
}
export function expectPresent<T>(value: T): NonNullable<T> {
	assertPresent(value);
	return value;
}

function hasMethod<T, K extends keyof T>(owner: T, key: K): owner is T & Required<Pick<T, K>> {
	return typeof owner[key] === "function";
}

export function expectCapability<T, K extends keyof T>(owner: T, key: K) {
	if (!hasMethod(owner, key)) throw new Error(`Missing method ${String(key)}`);
	return owner;
}
