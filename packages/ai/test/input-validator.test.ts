import { Type } from "typebox";
import { expect, it } from "vitest";
import { createInputValidator } from "@tome/ai/utils/validation";

it("separates strict checks from opt-in conversion and detaches the result from the caller", () => {
	const schema = Type.Object(
		{ page: Type.Integer({ minimum: 1 }), tags: Type.Array(Type.String()), q: Type.Optional(Type.String()) },
		{ additionalProperties: false },
	);
	const strict = createInputValidator(schema);
	const form = createInputValidator(schema, { coerce: true });
	const input = { page: "42", tags: ["sample"], q: null };
	expect(strict.check(input)).toBe(false);
	expect(form.check(input)).toBe(false);
	expect(() => strict.read(input)).toThrow(/page/);
	const output = form.read(input);
	const n: number = output.page;
	expect(n).toBe(42);
	expect(output).toEqual({ page: 42, tags: ["sample"] });
	output.tags.push("new");
	expect(input).toEqual({ page: "42", tags: ["sample"], q: null });
	expect(form.check(output)).toBe(true);
	expect(() => form.read({ ...input, page: "invalid" })).toThrow(/page/);
	expect(() => form.read({ ...input, page: "0" })).toThrow();
});

it("checks draft 7 tuples, ignores newer keywords and treats a reference as the whole assertion", () => {
	const legacy = createInputValidator(
		{
			$schema: "http://json-schema.org/draft-07/schema#",
			type: "object",
			definitions: { count: { type: "integer" } },
			properties: {
				values: { type: "array", items: [{ $ref: "#/definitions/count", maximum: 2 }], additionalItems: false },
				pinned: { type: "boolean" },
			},
			dependencies: { pinned: ["values"] },
			dependentRequired: { values: ["extra"] },
		},
		{ coerce: true },
	);
	expect(legacy.read({ values: ["3"], pinned: "true" })).toEqual({ values: [3], pinned: true });
	expect(legacy.check({ values: [4, 5] })).toBe(false);
	expect(legacy.check({ pinned: true })).toBe(false);
	expect(() => legacy.read({ values: [0, 1] })).toThrow();
});

it("checks modern prefixes and reference siblings, and keeps the prepared constraints after the original is edited", () => {
	const spec = {
		$defs: { n: { type: "integer" } },
		type: "array",
		prefixItems: [{ $ref: "#/$defs/n", maximum: 4 }],
		items: false,
	};
	const modern = createInputValidator(spec, { draft: "2020-12", coerce: true });
	const declared = createInputValidator({ ...spec, $schema: "https://json-schema.org/draft/2020-12/schema" });
	expect(declared.check([1, 2])).toBe(false);
	expect(declared.check([4])).toBe(true);
	spec.prefixItems.splice(0);
	expect(modern.read(["3"])).toEqual([3]);
	expect(modern.check([4])).toBe(true);
	expect(modern.check([5])).toBe(false);
	expect(modern.check([1, 2])).toBe(false);
	expect(() => modern.read([5])).toThrow();
	expect(createInputValidator({ dependencies: { a: ["b"] } }).check({ a: 1 })).toBe(true);
});

it("uses a detached set of local schemas for nested references, checks and conversions", () => {
	const count = { $id: "https://example.test/kinds/count", type: "integer", minimum: 2 };
	const reader = createInputValidator(
		{ $id: "https://example.test/forms/start", $ref: "fields" },
		{
			documents: {
				"https://example.test/forms/fields": {
					type: "object",
					required: ["count"],
					properties: { count: { $ref: "../kinds/count" }, banned: { $ref: "deny" } },
				},
				"https://example.test/forms/deny": false,
				"https://example.test/kinds/count": count,
			},
			coerce: true,
		},
	);
	count.minimum = 100;
	expect(reader.check({ count: "3" })).toBe(false);
	expect(reader.check({ count: 3 })).toBe(true);
	expect(reader.check({ count: 3, banned: false })).toBe(false);
	expect(reader.read({ count: "3" })).toEqual({ count: 3 });
	expect(() => reader.read({ count: "1" })).toThrow(/count/);
});

it("ignores a draft 7 reference's sibling identifier when resolving the target", () => {
	const reader = createInputValidator({
		$schema: "http://json-schema.org/draft-07/schema#",
		$id: "https://example.test/record",
		definitions: { enabled: { type: "boolean" } },
		properties: { active: { $id: "other", $ref: "#/definitions/enabled" } },
	});
	expect(reader.check({ active: false })).toBe(true);
	expect(reader.check({ active: 0 })).toBe(false);
});

it("applies format assertions only when requested and never rewrites data literals", () => {
	const spec = {
		properties: { address: { type: "string", format: "email" }, data: { const: { format: "email" } } },
	};
	const input = { address: "pending", data: { format: "email" } };
	expect(createInputValidator(spec).check(input)).toBe(true);
	expect(createInputValidator(spec).check({ data: {} })).toBe(false);
	const strict = createInputValidator(spec, { assertFormats: true });
	expect(strict.check(input)).toBe(false);
	expect(strict.check({ address: "me@example.test" })).toBe(true);
});

it("resolves dynamic anchors from the whole referenced document", () => {
	const id = "https://example.test/rules";
	const reader = createInputValidator(
		{ $ref: `${id}#/$defs/item` },
		{
			documents: {
				[id]: {
					$id: id,
					$defs: { item: { $dynamicRef: "#choice" }, kind: { $dynamicAnchor: "choice", type: "string" } },
				},
			},
		},
	);
	expect(reader.check("blue")).toBe(true);
	expect(reader.check(3)).toBe(false);
});

it("requires an explicit local declaration before switching a schema vocabulary", () => {
	const id = "https://example.test/records";
	const base = "https://json-schema.org/draft/2020-12";
	const meta = {
		$id: id,
		$schema: `${base}/schema`,
		$vocabulary: { [`${base}/vocab/core`]: true, [`${base}/vocab/applicator`]: true, "urn:demo:optional": false },
		required: ["properties"],
	};
	const spec = { $schema: id, properties: { state: { enum: ["ok"] }, disabled: false } };
	const reader = createInputValidator(spec, { documents: { [id]: meta } });
	expect(reader.check({ state: "pending" })).toBe(true);
	expect(reader.check({ disabled: true })).toBe(false);
	expect(() => createInputValidator(spec)).toThrow();
	expect(() => createInputValidator({ $schema: id }, { documents: { [id]: meta } })).toThrow();
	meta.$vocabulary["urn:demo:optional"] = true;
	expect(() => createInputValidator(spec, { documents: { [id]: meta } })).toThrow(/vocabulary/);
});

it("rejects bad options, invalid documents, conflicting addresses and non-JSON values before use", () => {
	for (const options of [
		{ documents: ["not a map"] },
		{ documents: { local: {} } },
		{ documents: { "https://example.test/a#b": {} } },
		{ documents: { "https://example.test": {}, "https://example.test/#": true } },
		{
			documents: {
				"https://example.test": {
					get schema() {
						throw new Error("read getter");
					},
				},
			},
		},
		{ documents: { "https://example.test": { type: "missing" } } },
		{ documents: { "https://example.test": [] } },
		{ assertFormats: "yes" },
		{ legacyDependencies: 1 },
	])
		expect(() => Reflect.apply(createInputValidator, undefined, [{}, options])).toThrow(TypeError);
});

it("rejects unresolved or unbounded references while allowing a recursive value with a base case", () => {
	const finite = createInputValidator({ type: "object", properties: { child: { $ref: "#" } } });
	expect(finite.check({ child: { child: {} } })).toBe(true);
	expect(finite.check({ child: null })).toBe(false);
	const missing = createInputValidator({ $ref: "https://example.test/unknown" });
	expect(missing.check(12)).toBe(false);
	expect(() => missing.read(12)).toThrow(/unresolved reference/);
	const loop = createInputValidator({ $dynamicRef: "#" });
	expect(loop.check(12)).toBe(false);
	expect(() => loop.read(12)).toThrow(/validation limits/);
});

it("refuses ambiguous identifiers and incomplete local meta-schemas", () => {
	const id = "https://example.test/unique";
	expect(() => createInputValidator({ $id: id }, { documents: { [id]: {} } })).toThrow(/Duplicate/);
	expect(() =>
		createInputValidator(
			{ $schema: id },
			{
				documents: { [id]: { $id: id, $schema: "https://json-schema.org/draft/2020-12/schema" } },
			},
		),
	).toThrow(/Invalid local meta-schema/);
});

it("checks signed zeros, evaluated properties and strict formats in structured input", () => {
	const set = createInputValidator({ type: "array", uniqueItems: true });
	expect(set.check([0, -0])).toBe(false);
	expect(set.check([{ value: -0 }, { value: 0 }])).toBe(false);
	const shape = createInputValidator({
		$ref: "#/$defs/plain",
		$defs: { plain: { properties: { text: true } } },
		properties: { detailed: { type: "boolean" } },
		if: { properties: { detailed: { const: true } } },
		// biome-ignore lint/suspicious/noThenProperty: JSON Schema conditional keyword
		then: { properties: { text: { type: "string" } } },
		unevaluatedProperties: false,
	});
	expect(shape.check({ detailed: false, text: 1 })).toBe(true);
	expect(shape.check({ detailed: true, text: 1 })).toBe(false);
	expect(shape.check({ detailed: false, hidden: 1 })).toBe(false);
	const time = createInputValidator({ format: "date-time" }, { assertFormats: true });
	expect(time.check("2026-10-03T11:00:00Z[America/Toronto]")).toBe(false);
});

it("checks international email addresses with literal IPs without changing unrelated formats", () => {
	const mail = createInputValidator({ format: "idn-email" }, { assertFormats: true });
	for (const value of ["é@exemple.test", "é@[192.0.2.1]", "雷@[IPv6:2001:db8::a]", 2]) {
		expect(mail.check(value)).toBe(true);
	}
	for (const value of ["é@[192.0.2.300]", "é@[IPv6:not-an-ip]", "@[::1]", "a..b@[127.0.0.1]", "no-address"]) {
		expect(mail.check(value)).toBe(false);
		expect(() => mail.read(value)).toThrow(/email/);
	}
});

it("can keep older dependencies in modern forms, and follows a linked document's declared draft", () => {
	const shipping = { dependencies: { delivery: ["address"] } };
	const form = createInputValidator(shipping, { legacyDependencies: true });
	expect(form.check({ delivery: true })).toBe(false);
	expect(form.check({ delivery: true, address: "local" })).toBe(true);
	const id = "https://example.test/options";
	const reader = createInputValidator(
		{ $ref: id },
		{
			draft: "7",
			documents: {
				[id]: {
					$schema: "https://json-schema.org/draft/2019-09/schema",
					dependentRequired: { unit: ["amount"] },
					prefixItems: [false],
				},
			},
		},
	);
	expect(reader.check({ unit: "day" })).toBe(false);
	expect(reader.check({ unit: "day", amount: 1 })).toBe(true);
	expect(reader.check(["allowed"])).toBe(true);
	const modern = createInputValidator(
		{ $ref: id },
		{ documents: { [id]: { $schema: "http://json-schema.org/draft-07/schema#", ...shipping } } },
	);
	expect(modern.check({ delivery: true })).toBe(false);
});

it("honors format checks chosen by an explicitly supplied local vocabulary", () => {
	const id = "https://example.test/typed";
	const base = "https://json-schema.org/draft/2020-12";
	const documents = {
		[id]: {
			$id: id,
			$schema: `${base}/schema`,
			$vocabulary: { [`${base}/vocab/core`]: true, [`${base}/vocab/format-assertion`]: false },
		},
	};
	const reader = createInputValidator({ $schema: id, format: "ipv6" }, { documents });
	expect(reader.check("::1")).toBe(true);
	expect(reader.check("not an address")).toBe(false);
	expect(() => createInputValidator({ $schema: id, format: "internal" }, { documents })).toThrow(/format/);
});

it("reads older recursive declarations and evaluates only enabled vocabularies", () => {
	const id = "https://example.test/legacy-rules";
	const base = "https://json-schema.org/draft/2019-09";
	const meta = {
		$id: id,
		$schema: `${base}/schema`,
		$recursiveAnchor: true,
		$vocabulary: { [`${base}/vocab/core`]: true, [`${base}/vocab/validation`]: true },
	};
	const reader = createInputValidator(
		{ $schema: id, type: "object", properties: { unused: false } },
		{ documents: { [id]: meta } },
	);
	expect(reader.check({ unused: 1 })).toBe(true);
	expect(reader.check("hello")).toBe(false);
	expect(() => createInputValidator({ $schema: id }, { documents: { [id]: {} } })).toThrow(/local meta-schema/);
});

it("treats JSON as data and keeps getters out of checks", () => {
	const reader = createInputValidator({ type: "object" });
	const cyclic: Record<string, unknown> = {};
	cyclic.cycle = cyclic;
	const dynamic = {
		get role() {
			throw new Error("read getter");
		},
	};
	const sparse = new Array<string>(2);
	sparse[1] = "second";
	const disguised = Object.assign(new Array<string>(1), { hidden: "extra" });
	for (const value of [
		new Date(),
		new Map(),
		{ date: new Date() },
		{ tags: [undefined] },
		{ tags: sparse },
		{ tags: disguised },
		cyclic,
		dynamic,
	]) {
		expect(reader.check(value)).toBe(false);
		expect(() => reader.read(value)).toThrow("Expected JSON input");
	}
	expect(reader.read({ data: Object.create(null) })).toEqual({ data: {} });
});

it("keeps uncloneable live objects out of strict checks and preserves access errors", () => {
	const validator = createInputValidator({ type: "object" });
	const view = new Proxy({}, {});
	expect(validator.check(view)).toBe(false);
	expect(() => validator.read(view)).toThrow(/JSON input/);
	const problem = new Error("View unavailable");
	const lost = new Proxy(
		{},
		{
			ownKeys() {
				throw problem;
			},
		},
	);
	expect(() => validator.check(lost)).toThrow(problem);
	expect(() => validator.read(lost)).toThrow(problem);
});

it("accepts primitive and boolean schemas and rejects malformed, mixed or unsupported schemas up front", () => {
	expect(createInputValidator(Type.Integer(), { coerce: true }).read("3")).toBe(3);
	expect(createInputValidator(true).check(null)).toBe(true);
	expect(createInputValidator(false).check(null)).toBe(false);
	expect(createInputValidator(true).check({ invalid: Infinity })).toBe(false);
	expect(() => createInputValidator(true).read({ invalid: Infinity })).toThrow();
	expect(() => createInputValidator({ type: "missing" })).toThrow();
	expect(() => createInputValidator(new Date())).toThrow();
	expect(() => Reflect.apply(createInputValidator, undefined, [[]])).toThrow();
	expect(() =>
		createInputValidator({
			type: "object",
			properties: { x: { $schema: "http://json-schema.org/draft-07/schema#" } },
		}),
	).toThrow();
	expect(() => createInputValidator({ type: "array", items: [{ type: "integer" }] })).toThrow();
	expect(() => createInputValidator({ $schema: "unknown" })).toThrow();
	expect(() => createInputValidator({ $schema: 7 })).toThrow();
	expect(() =>
		createInputValidator({ $schema: "http://json-schema.org/draft-07/schema#" }, { draft: "2020-12" }),
	).toThrow();
	expect(() => Reflect.apply(createInputValidator, undefined, [{}, { draft: "next" }])).toThrow();
	expect(() => Reflect.apply(createInputValidator, undefined, [{}, { coerce: "yes" }])).toThrow();
});
