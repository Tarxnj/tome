// Test runner adapter only; the installed runtime uses no Node assertion shim.
import { assert } from "chai";

export default {
	equal: assert.strictEqual,
	notEqual: assert.notStrictEqual,
	deepEqual: assert.deepStrictEqual,
	ok: assert.isOk,
	fail: assert.fail,
	async rejects(body, ErrorType) {
		try {
			await body();
		} catch (error) {
			if (ErrorType instanceof RegExp) assert.match(error.message, ErrorType);
			else if (ErrorType !== undefined) assert.instanceOf(error, ErrorType);
			return;
		}
		assert.fail("Expected the operation to reject");
	},
};
