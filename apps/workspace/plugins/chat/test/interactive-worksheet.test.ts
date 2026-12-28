import { describe, expect, it } from "vitest";
import { parseAnswer } from "../web/answers/panel.js";

const inputs =
	'<number id="hours" label="Hours" value="8" min="0" max="168" step="0.5"/><number id="rate" label="Hourly rate" value="20"/>';
const comparison =
	'<table label="Plan comparison" rowlabel="Plan" columns="Monthly|Annual"><tr label="Standard"><cell value="hours*rate" format="USD"/><cell value="hours*rate*12" format="USD"/></tr><tr label="With support"><cell value="hours*rate+10" format="USD"/><cell value="(hours*rate+10)*12" format="USD"/></tr></table>';
const sheet = `<panel title="Service estimate">${inputs}${comparison}</panel>`;

describe("interactive worksheets", () => {
	it("uses editable finite numbers and calculates every comparison cell from the current inputs", () => {
		const parsed = parseAnswer(sheet);
		expect(parsed?.controls.get("hours")).toMatchObject({ kind: "number", value: 8, min: 0, max: 168, step: 0.5 });
		expect(parsed?.controls.get("rate")).toMatchObject({ kind: "number", min: -1e12, max: 1e12, step: "any" });
		const table = parsed?.children.find((item) => item.kind === "table");
		if (table?.kind !== "table") throw Error("Comparison table missing");
		expect(table.columns).toEqual(["Monthly", "Annual"]);
		expect(table.rowlabel).toBe("Plan");
		expect(table.rows.map((row) => row.label)).toEqual(["Standard", "With support"]);
		const values = new Map([
			["hours", 10.5],
			["rate", 20],
		]);
		expect(table.rows.map((row) => row.cells.map((cell) => cell.value(values)))).toEqual([
			[210, 2520],
			[220, 2640],
		]);
		expect(table.rows[0]?.cells[0]?.format).toBe("USD");
	});

	it.each([0.1, -0.1, 0.3, 1.1])("aligns decimal defaults without subtracting a distant minimum: %s", (value) => {
		expect(
			parseAnswer(
				`<panel title="Decimals"><number id="n" label="Decimal" value="${value}" step="0.1"/></panel>`,
			)?.controls.get("n")?.value,
		).toBe(value);
	});

	it("keeps completed inputs and rows visible at every stream cut", () => {
		const start = `<panel title="Service estimate">${inputs}`;
		for (let cut = 0; cut <= comparison.length; cut++) {
			const parsed = parseAnswer(start + comparison.slice(0, cut), true);
			expect(parsed?.controls.get("hours")?.value, String(cut)).toBe(8);
			const table = parsed?.children.find((item) => item.kind === "table");
			if (table?.kind === "table") for (const row of table.rows) expect(row.cells).toHaveLength(2);
		}
		expect(parseAnswer(start + comparison)).toBeUndefined();
		expect(parseAnswer(sheet)?.children.at(-1)?.kind).toBe("table");
	});

	it("permits signed decimal and scientific values without scripting or HTML interpretation", () => {
		const parsed = parseAnswer(
			'<panel title="Worksheet"><number id="delta" label="Change &lt; 0" value="-2.5e-3"/><table label="A &amp; B" columns="Result"><tr label="&lt;button&gt;"><cell value="delta / 0"/></tr></table></panel>',
		);
		expect(parsed?.controls.get("delta")).toMatchObject({ value: -0.0025, label: "Change < 0" });
		const table = parsed?.children.at(-1);
		if (table?.kind !== "table") throw Error("Table missing");
		expect(table.rows[0]?.label).toBe("<button>");
		expect(table.rows[0]?.cells[0]?.value(new Map([["delta", 1]]))).toBeNaN();
	});

	it.each([
		'<number id="n" label="Bad" value="NaN"/>',
		'<number id="n" label="Bad" value="1e13"/>',
		'<number id="n" label="Bad" min="-1e13"/>',
		'<number id="n" label="Bad" max="1e13"/>',
		'<number id="n" label="Bad" min="2" max="1"/>',
		'<number id="n" label="Bad" value="-1" min="0"/>',
		'<number id="n" label="Bad" step="0"/>',
		'<number id="n" label="Bad" step="Infinity"/>',
		'<number id="n" label="Bad" step="1e-100"/>',
		'<number id="n" label="Bad" value="0.001" step="0.1"/>',
		'<number id="n" label="Bad" value="0.3" min="0" step="0.5"/>',
		'<number id="n" label="Bad" oninput="fetch(1)"/>',
		'<number id="n" label="Bad"/><number id="n" label="Duplicate"/>',
		'<cell value="1"/>',
		'<tr label="Stray"><cell value="1"/></tr>',
		'<table label="Empty" columns="Price"></table>',
		'<table label="Bad" columns="Price|Price"><tr label="A"><cell value="1"/><cell value="2"/></tr></table>',
		'<table label="Bad" columns="Price||Total"><tr label="A"><cell value="1"/></tr></table>',
		'<table label="Bad" columns="Price"><tr label="A"></tr></table>',
		'<table label="Bad" columns="Price"><tr label="A"><cell value="1"/><cell value="2"/></tr></table>',
		'<table label="Bad" columns="Price"><tr label="A"><cell value="window.location"/></tr></table>',
		'<table label="Bad" columns="Price"><tr label="A"><cell value="1" format="bad"/></tr></table>',
		'<table label="Bad" columns="Price"><tr label="A"><number id="n" label="No"/></tr></table>',
		'<table label="Bad" columns="Price"><tr label="A"><cell value="1" onclick="alert(1)"/></tr></table>',
		'<table label="Bad" columns="Price"><tr label="A"><cell value="1"/></tr><tr label="A"><cell value="2"/></tr></table>',
		`<table label="Bad" columns="${Array.from({ length: 9 }, (_, i) => i).join("|")}"><tr label="A"><cell value="1"/></tr></table>`,
		`<table label="Bad" columns="Price">${Array.from({ length: 13 }, (_, i) => `<tr label="${i}"><cell value="1"/></tr>`).join("")}</table>`,
		inputs + comparison.repeat(4),
	])("rejects malformed, executable or oversized worksheet content %#", (body) => {
		expect(parseAnswer(`<panel title="Unsafe">${body}</panel>`)).toBeUndefined();
	});
});
