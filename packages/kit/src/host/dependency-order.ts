/** Emit each dependency once before its dependents, following declaration order even across shared branches. */
export function dependencyOrder<T extends object>(
	items: ReadonlyMap<string, T>,
	requires: (item: T) => readonly string[] | undefined,
	kind: string,
): T[] {
	const ordered = new Map<string, T>();
	const active = new Set<string>();
	const stack: { id: string; item: T; children: Iterator<string> }[] = [];
	function enter(id: string, item: T) {
		if (active.has(id)) throw new Error(`${kind} dependency cycle at ${id}`);
		active.add(id);
		stack.push({ id, item, children: (requires(item) ?? []).values() });
	}
	for (const [id, item] of items) {
		if (ordered.has(id)) continue;
		enter(id, item);
		for (let frame = stack.at(-1); frame; frame = stack.at(-1)) {
			const dependency = frame.children.next();
			if (dependency.done) {
				stack.pop();
				active.delete(frame.id);
				ordered.set(frame.id, frame.item);
				continue;
			}
			if (ordered.has(dependency.value)) continue;
			const found = items.get(dependency.value);
			if (!found) throw new Error(`${kind} ${frame.id} requires ${dependency.value}`);
			enter(dependency.value, found);
		}
	}
	return [...ordered.values()];
}
