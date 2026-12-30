import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";

export async function collect() {
	if (!global.gc) throw new Error("Run this check with node --expose-gc");
	// End the current WeakRef job and let V8 collect off the test's active stack.
	for (let pass = 0; pass < 4; pass++) {
		await setImmediate();
		await global.gc({ type: "major", execution: "async" });
	}
	return process.memoryUsage();
}

export function checkReleased(refs) {
	assert.ok(refs.length, "No objects were tracked");
	const retained = refs.flatMap((ref, index) => (ref.deref() === undefined ? [] : [index]));
	assert.equal(retained.length, 0, `Objects survived release and forced collection at indices ${retained.join(", ")}`);
}
