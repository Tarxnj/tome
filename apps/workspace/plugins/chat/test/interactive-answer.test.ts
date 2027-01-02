import { createAnswerMemory } from "../web/answers/answer-memory.js";
import { describe, expect, it } from "vitest";
import { display } from "../web/answers/format.js";
import { compileExpression } from "../web/answers/expression.js";
import { parseAnswer } from "../web/answers/panel.js";

const example = `<panel title="Delivery estimate">
<range id="units" label="Units" min="1" max="20" value="4"/>
<choice id="tier" label="Delivery" options="Ground:5|Express:15"/>
<toggle id="tax" label="Sales tax" value="1"/>
<row>
<stat label="Order" value="units * 20 + tier" format="USD"/>
<stat label="With tax" value="(units * 20 + tier) * (1 + tax * 0.1)" format="USD"/>
</row>
<plot label="Total by quantity" x="units" value="units * 20 + tier" format="USD"/>
<bar label="Capacity" value="units" max="20"/>
<text>Excludes customs &amp; duty.</text>
</panel>`;

describe("interactive answers", () => {
	it("scopes a plot axis to its chart without turning it into a slider or a submitted answer", () => {
		const plot = '<plot label="Distance" x="t" axis="Time" min="0" max="5" value="5*t**2"/>';
		const before = '<panel title="Fall"><diagram label="Start"><dot x="100" y="25" r="4"/></diagram>';
		const panel = parseAnswer(`${before}${plot}</panel>`);
		expect(panel?.controls.size).toBe(0);
		expect(parseAnswer(before + plot.slice(0, -1), true)?.children).toHaveLength(1);
		expect(parseAnswer(before + plot, true)?.children).toHaveLength(2);
		const chart = panel?.children.at(-1);
		if (chart?.kind !== "plot") throw new Error("Missing chart");
		expect(chart.x).toMatchObject({ label: "Time", min: 0, max: 5 });
		expect(chart.value(new Map([["t", 3]]))).toBe(45);
		expect(parseAnswer(`${before}${plot}<stat label="Out of scope" value="t"/></panel>`)).toBeUndefined();
	});
	it("allows an exact input to change a plot with its own fixed horizontal axis", () => {
		const panel = parseAnswer(
			'<panel title="Plan"><number id="rate" label="Rate" value="5"/><plot label="Cost" min="0" max="12" x="m" value="m*rate"/></panel>',
		);
		expect([...(panel?.controls.keys() ?? [])]).toEqual(["rate"]);
	});
	it("keeps controls usable at each stream cut and computes only from the selected values", () => {
		const ready = example.indexOf("<choice");
		for (let i = 0; i <= example.length; i++) {
			const partial = parseAnswer(example.slice(0, i), true);
			if (i >= ready) expect(partial?.controls.get("units")?.value, String(i)).toBe(4);
		}
		const result = parseAnswer(example);
		expect(result?.title).toBe("Delivery estimate");
		expect(result?.controls.size).toBe(3);
		expect(result?.children.at(-1)).toMatchObject({ kind: "text", value: "Excludes customs & duty." });
		const row = result?.children.find((item) => item.kind === "row");
		if (row?.kind !== "row") throw new Error("Summary row missing");
		const price = row.children.at(1);
		if (price?.kind !== "stat") throw new Error("Price missing");
		expect(
			price.value(
				new Map([
					["units", 3],
					["tier", 5],
					["tax", 1],
				]),
			),
		).toBeCloseTo(71.5);
		expect(
			price.value(
				new Map([
					["units", 3],
					["tier", 15],
					["tax", 0],
				]),
			),
		).toBe(75);
	});

	it("keeps fractional slider values aligned to the native control and decodes labels as text", () => {
		const panel = parseAnswer(
			`<panel title="Choose"><box><range id="x" label="Hours &lt; 1" min="0.1" max="0.9" step=".1" value="0.3"/><text>Escaped &quot;quotes&quot;.</text></box></panel>`,
		);
		expect(panel?.controls.get("x")).toMatchObject({ label: "Hours < 1", value: 0.3 });
	});
	it("waits for visible content and keeps usable controls beside empty layout tags", () => {
		const start = '<panel title="Summary"><box><row></row><text> </text>';
		expect(parseAnswer(start, true)).toBeUndefined();
		const ready = `${start}<toggle id="tax" label="Tax"/>`;
		expect(parseAnswer(ready, true)?.controls.has("tax")).toBe(true);
		expect(parseAnswer(`${ready}</box></panel>`)?.controls.has("tax")).toBe(true);
	});
	it("accepts decimal steps when the lower bound is much larger than the step", () => {
		const range = (value: string) =>
			parseAnswer(
				`<panel title="Price"><range id="x" label="Price" min="100.1" max="102" step=".1" value="${value}"/></panel>`,
			);
		expect(range("100.2")?.controls.get("x")?.value).toBe(100.2);
		expect(range("100.21")).toBeUndefined();
		expect(
			parseAnswer(
				'<panel title="Single step"><range id="x" label="Rate" min=".1" max=".3" step=".2" value=".3"/></panel>',
			)?.controls.get("x")?.value,
		).toBe(0.3);
	});
	it.each([
		"<box><row></row></box>",
		"<text>   </text>",
		'<range id="x" label="Visits" step="10" value="15"/>',
		'<range id="x" label="Off-grid" min="1e15" max="1000000000000100" value="1000000000000000.4"/>',
		'<range id="x" label="Huge" min="1e20" max="1.0000000001e20" step="100"/>',
		'<choice id="c" label="Plan" options="Team:1|Team:2"/>',
		'<choice id="c" label="Plan" options="Team:1|Basic:2" value="3"/>',
		'<choice id="c" label="Plan" options="Team:1"/>',
		'<choice id="c" label="Plan" options="Bad:3:1|Basic:2"/>',
		'<stat label="Missing"/>',
		'<stat label="Broken" value="2" format="bad"/>',
		'<bar label="Bad" value="2" max="0"/>',
		'<toggle id="q" label="Option" value="7"/>',
		'<toggle id="q" label="Option" value="1e1000"/>',
		'<toggle id="q" label=""/>',
		'<toggle id="q" label="Z" bad/>',
		`<range id="x" label="Y"/>${'<plot label="Line" x="x" value="x"/>'.repeat(4)}`,
		'<script src="https://invalid.invalid"/>',
		'<range id="r" label="x" oninput="alert(1)"/>',
		'<stat value="window.location" label="Name"/>',
		'<stat value="missing" label="Name"/>',
		'<plot x="no" value="0" label="Chart"/>',
		'<plot x="a" min="10" max="10" value="a" label="Chart"/>',
		'<plot x="a" min="-1e308" max="1e308" value="a" label="Chart"/>',
		'<plot x="bad name" min="0" max="1" value="0" label="Chart"/>',
		'<plot x="a" min="0" max="1" value="b" label="Chart"/>',
		'<range id="t" label="Time"/><plot x="t" min="1" max="5" value="t" label="Chart"/>',
		'<toggle label="Bad" id="__proto__"/>',
		'<choice id="c" label="A" options="a:1|b:1"/>',
		'<range id="r" label="X" min="1" max="1"/>',
		'<toggle id="x" label="A"/><range id="x" label="B"/>',
		'<toggle id="x" id="y" label="Z"/>',
		'<range id="x" label="Y" step="0"/>',
		'<range id="x" label="Y" min="Infinity"/>',
		"<text>This is incomplete",
		'<text><img src="local"/></text>',
		"<row></box>",
		"<text>ok</text>".repeat(75),
		`<text>${"z".repeat(20000)}</text>`,
		`${"<row>".repeat(15)}<text>ok</text>${"</row>".repeat(15)}`,
	])("rejects unsafe, ambiguous or unbounded panel content %#", (body) => {
		expect(parseAnswer(`<panel title="Example">${body}</panel>`)).toBeUndefined();
	});
	it("only renders the reserved root and requires closure when the message is complete", () => {
		for (const invalid of [
			"",
			"<box/>",
			example.slice(0, -1),
			example + example,
			`${example}text`,
			'<panel title="Only"></panel>',
		])
			expect(parseAnswer(invalid)).toBeUndefined();
	});

	it("uses arithmetic precedence, handles invalid results and refuses dynamic calls", () => {
		const inputs = new Map([["x", 5]]);
		for (const [expression, value] of [
			["-x + 2 * 3", 1],
			["(x + 3) / 4", 2],
			["2 ** 3 ** 2", 512],
			["+x - .5", 4.5],
			["7.5e-2 * 100", 7.5],
			["x / 0", Number.NaN],
		] as const)
			expect(compileExpression(expression, inputs)(inputs)).toBe(value);
		for (const bad of ["", ".", "x[0]", "foo()", "1,2", "1e9999", "x+", "x 1", "(x", `${"0+".repeat(100)}0`]) {
			expect(() => compileExpression(bad, inputs)).toThrow();
		}
	});
});

describe("interactive diagrams", () => {
	const head = '<panel title="Crank"><range id="a" label="Angle" max="180" value="90"/>';
	const diagram = `<diagram label="Angle of rotation">
		<line x1="80" y1="90" x2="80+50*cos(a*pi/180)" y2="90-50*sin(a*pi/180)" />
		<dot x="80" y="40" r="5"/>
		<circle x="80" y="90" r="50" tone="muted"/>
		<label x="180" y="25" text="Quarter turn"/>
	</diagram>`;
	it("renders geometry from completed shapes and the current input", () => {
		for (let i = 0; i <= diagram.length; i++)
			expect(parseAnswer(head + diagram.slice(0, i), true)?.controls.get("a")?.value, String(i)).toBe(90);
		const picture = parseAnswer(`${head}${diagram}</panel>`)?.children[1];
		if (picture?.kind !== "diagram") throw new Error("Diagram missing");
		const line = picture.shapes[0];
		if (line?.kind !== "line") throw new Error("Line missing");
		expect(line.y2(new Map([["a", 90]]))).toBeCloseTo(40);
		expect(line.x2(new Map([["a", 180]]))).toBeCloseTo(30);
		expect(picture.shapes.map((s) => s.kind)).toEqual(["line", "dot", "circle", "label"]);
	});
	it("accepts numeric functions without exposing arbitrary calls", () => {
		const values = new Map([["a", -2]]);
		for (const [formula, result] of [
			["max(1,min(3,abs(a)))", 2],
			["sqrt(9)", 3],
			["round(1.6)", 2],
			["sin(pi/2)", 1],
			["cos(0)", 1],
			["sqrt(-1)", NaN],
		] as const)
			expect(compileExpression(formula, values)(values)).toBe(result);
		for (const bad of [
			"a(42)",
			"Math.sin(0)",
			"pow(2,2)",
			"constructor(0)",
			"cos(1,2)",
			"max(1)",
			"min(1,)",
			"round(1",
			"sin()",
		])
			expect(() => compileExpression(bad, values)).toThrow();
	});
	it.each([
		'<circle x="0" y="1" r="1"/>',
		'<diagram label="X"/>',
		'<diagram label="X"></diagram>',
		'<diagram label="X"><box/></diagram>',
		'<diagram label="X"><text>ok</text></diagram>',
		'<diagram label="X"><line x1="0" y1="0" x2="2" y2="9" tone="url(bad)"/></diagram>',
		'<diagram label="X"><link href="x" /></diagram>',
		'<diagram label="X"><diagram label="Y"/></diagram>',
		'<diagram label="X"><label x="1" y="2" text="3" onload="bad"/></diagram>',
		'<diagram label="X"><circle x="1" y="2" r="3"></circle></diagram>',
		'<diagram label="X"><dot x="noSuchControl" y="2" r="3"/></diagram>',
	])("refuses invalid, stray or executable shapes %#", (body) => {
		expect(parseAnswer(`${head}${body}</panel>`)).toBeUndefined();
	});
});

describe("displaying interactive answers", () => {
	it.each(["number", "percent", "USD"])("preserves nonzero quantities in %s", (format) => {
		expect(display("en-US", 0.00003, format)).not.toEqual(display("en-US", 0, format));
		expect(display("en-US", -0.00003, format)).not.toEqual(display("en-US", -0, format));
		expect(display("en-US", -0, format)).toEqual(display("en-US", 0, format));
		expect(display("en-US", 1e100, format).length).toBeLessThan(24);
		expect(display("en-US", 1e-100, format)).not.toEqual(display("en-US", 0, format));
	});
});

it("retains the most recently edited panels while scrolling and clears a reset panel", () => {
	const cache = createAnswerMemory();
	for (let i = 0; i < 128; i++) cache.save(String(i), new Map([["n", i]]));
	cache.save("0", new Map([["n", 8]]));
	cache.save("128", new Map([["n", 9]]));
	expect(cache.get("1")).toBeUndefined();
	expect(cache.get("0")?.get("n")).toBe(8);
	expect(cache.get("128")?.get("n")).toBe(9);
	cache.save("128", new Map());
	expect(cache.get("128")).toBeUndefined();
});

it("evicts and resets number drafts together with the values used for calculations", () => {
	const cache = createAnswerMemory();
	cache.saveDraft("bill", "tax", "8.5");
	cache.save("bill", new Map([["tax", 8.5]]));
	for (let i = 0; i < 128; i++) cache.save(String(i), new Map([["people", i]]));
	expect(cache.get("bill")).toBeUndefined();
	expect(cache.getDraft("bill", "tax")).toBeUndefined();

	cache.saveDraft("0", "people", "-");
	cache.saveDraft("1", "people", "2.");
	cache.save("1", new Map());
	expect(cache.getDraft("1", "people")).toBeUndefined();
	cache.save("new", new Map([["people", 3]]));
	cache.saveDraft("other", "people", "-");
	expect(cache.getDraft("0", "people")).toBe("-");
	expect(cache.get("0")?.get("people")).toBe(0);
	expect(cache.get("2")).toBeUndefined();
});

it("uses the selected interface locale for numerical replies even after changing languages", () => {
	expect(display("en-US", 12345.5)).toBe("12,345.5");
	expect(display("de-DE", 12345.5)).toBe("12.345,5");
	expect(display("fr-CA", 12345.5)).toBe(new Intl.NumberFormat("fr-CA").format(12345.5));
	expect(display("en-US", 12345.5)).toBe("12,345.5");
});
