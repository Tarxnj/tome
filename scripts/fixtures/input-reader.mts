import assert from "node:assert/strict";
import { Type } from "@tome/ai";
import { createInputValidator, type InputValidationOptions } from "@tome/ai/utils/validation";

const form = createInputValidator(Type.Object({ count: Type.Integer() }), { coerce: true });
const source = { count: "4" };
const count: number = form.read(source).count;
assert.equal(count, 4);
assert.equal(form.check(source), false);
assert.equal(source.count, "4");

const options: InputValidationOptions = {
	documents: { "https://example.test/forms/count": { type: "integer", minimum: 1 } },
};
const field = createInputValidator({ $id: "https://example.test/forms/shipping", $ref: "count" }, options);
assert.equal(field.read(count), 4);
assert.equal(field.check(0), false);
assert.throws(() => field.read(source.count), TypeError);
