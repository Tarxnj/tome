// Keep persistent IDs and paths in the same UTF-16 order on every host, regardless of locale.
export function byText<K extends string>(key: K) {
	return (left: Record<K, string>, right: Record<K, string>) => {
		const a = left[key];
		const b = right[key];
		return a === b ? 0 : a < b ? -1 : 1;
	};
}
