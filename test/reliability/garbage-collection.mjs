import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";

export async function collect() {
	if (!global.gc) throw new Error("Run this check with node --expose-gc");
	// Let the current job release WeakRef targets before requesting collection.
	for (let pass = 0; pass < 4; pass++) {
		await setImmediate();
		global.gc();
	}
	return process.memoryUsage();
}

export function checkReleased(refs) {
	assert.ok(refs.length, "No objects were tracked");
	assert.equal(refs.filter((ref) => ref.deref()).length, 0, "Objects survived release and forced collection");
}
