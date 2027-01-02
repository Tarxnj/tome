import { compileExpression, type Expression } from "./expression.js";

import { type Diagram, readShape } from "./graph.js";

type Label = { label: string };
type Input = Label & { id: string; value: number };
type Range = Input & { kind: "range"; min: number; max: number; step: number };
type Axis = Label & { kind: "axis"; id: string; min: number; max: number };
type Control =
	| Range
	| (Input & { kind: "number"; min: number; max: number; step: number | "any" })
	| (Input & { kind: "toggle" })
	| (Input & { kind: "choice"; options: { label: string; value: number }[] });
type Calculation = Label & { value: Expression; format: string };
type Cell = Omit<Calculation, "label">;
type TableRow = Label & { cells: Cell[] };
type Comparison = Label & { kind: "table"; rowlabel: string; columns: string[]; rows: TableRow[] };
export type Plot = Calculation & { kind: "plot"; x: Range | Axis };
export type Item =
	| Control
	| Diagram
	| Plot
	| Comparison
	| (Calculation & { kind: "stat" })
	| (Calculation & { kind: "bar"; max: number })
	| { kind: "text"; value: string }
	| { kind: "row" | "box"; children: Item[] };

export type AnswerPanel = {
	title: string;
	children: Item[];
	controls: Map<string, Control>;
};

function text(value: string) {
	return value.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&amp;", "&");
}

function numeric(source: string) {
	if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(source)) throw new Error("Expected a number");
	const result = Number(source);
	if (!Number.isFinite(result)) throw new Error("Number too large");
	return result;
}

function decimal(value: number) {
	const [coefficient = "0", exponent = "0"] = String(value).split("e");
	const fraction = coefficient.includes(".") ? coefficient.length - coefficient.indexOf(".") - 1 : 0;
	return { coefficient: BigInt(coefficient.replace(".", "")), exponent: Number(exponent) - fraction };
}

function aligned(value: number, min: number, step: number) {
	const current = decimal(value);
	const base = decimal(min);
	const increment = decimal(step);
	const power = Math.min(current.exponent, base.exponent, increment.exponent);
	const scaled = (part: ReturnType<typeof decimal>) => part.coefficient * 10n ** BigInt(part.exponent - power);
	return (scaled(current) - scaled(base)) % scaled(increment) === 0n;
}

// Consume every attribute once. The renderer receives typed fields and never spreads model input onto a DOM element.
function attributes(source: string) {
	const fields = new Map<string, string>();
	const next = /\s+([a-z][a-z0-9]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|\{([^{}]+)\})/y;
	let offset = 0;
	while (offset < source.length) {
		const hit = next.exec(source);
		const name = hit?.[1];
		if (!hit || !name || fields.has(name)) throw new Error("Invalid attribute");
		const value = text(hit[2] ?? hit[3] ?? hit[4] ?? "").trim();
		if (!value || value.length > 320) throw new Error("Invalid attribute value");
		fields.set(name, value);
		offset = next.lastIndex;
	}
	function take(key: string, fallback?: string) {
		const value = fields.get(key) ?? fallback;
		if (value === undefined) throw new Error(`Missing ${key}`);
		fields.delete(key);
		return value;
	}
	function done() {
		if (fields.size) throw new Error("Unexpected attribute");
	}
	return { take, done };
}

function identifier(id: string) {
	if (!/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(id)) throw new Error("Invalid input name");
	return id;
}

function input(kind: string, label: string, take: ReturnType<typeof attributes>["take"]): Control {
	const id = identifier(take("id"));
	if (kind === "choice") {
		const options = take("options")
			.split("|")
			.map((pair) => {
				const [title, value, extra] = pair.split(":");
				if (!title?.trim() || value === undefined || extra !== undefined) throw new Error("Invalid choice");
				return { label: title.trim(), value: numeric(value.trim()) };
			});
		const values = new Set(options.map((option) => option.value));
		const first = options[0];
		if (
			!first ||
			options.length < 2 ||
			options.length > 10 ||
			values.size !== options.length ||
			new Set(options.map((option) => option.label)).size !== options.length
		)
			throw new Error("Invalid options");
		const value = numeric(take("value", String(first.value)));
		if (!values.has(value)) throw new Error("Missing default option");
		return { kind, id, label, value, options };
	}
	if (kind === "toggle") {
		const value = numeric(take("value", "0"));
		if (value !== 0 && value !== 1) throw new Error("Invalid toggle");
		return { kind, id, label, value };
	}
	if (kind === "number") {
		const min = numeric(take("min", "-1e12"));
		const max = numeric(take("max", "1e12"));
		const value = numeric(take("value", String(Math.min(max, Math.max(min, 0)))));
		const requested = take("step", "any");
		const step = requested === "any" ? requested : numeric(requested);
		if (
			min >= max ||
			Math.abs(min) > 1e12 ||
			Math.abs(max) > 1e12 ||
			value < min ||
			value > max ||
			(step !== "any" && (step <= 0 || step > max - min || min + step === min || max - step === max))
		)
			throw new Error("Invalid number input");
		if (step !== "any" && !aligned(value, min, step)) throw new Error("Number does not match its step");
		return { kind, id, label, value, min, max, step };
	}
	if (kind !== "range") throw new Error("Unknown control");
	const min = numeric(take("min", "0"));
	const max = numeric(take("max", "100"));
	const value = numeric(take("value", String(min)));
	const step = numeric(take("step", "1"));
	const limit = 1e9;
	const steps = (max - min) / step;
	const increments = (value - min) / step;
	// Subtracting a nonzero minimum can lose precision. Bound that error to a small fraction of one step.
	const tolerance = 8 * Number.EPSILON * Math.max(1, increments, Math.min(limit, Math.abs(min / step)));
	if (!(max > min && step > 0 && steps >= 1 - tolerance && steps <= limit && value >= min && value <= max))
		throw new Error("Invalid range");
	// Native sliders snap off-grid values. Reject them before showing a different calculated result.
	if (min + step === min || max - step === max || Math.abs(increments - Math.round(increments)) > tolerance)
		throw new Error("Unrepresentable slider value");
	return { kind, id, label, value, min, max, step };
}

function calculation(take: ReturnType<typeof attributes>["take"], names: { has(name: string): boolean }): Cell {
	const value = compileExpression(take("value"), names);
	const format = take("format", "number");
	if (!/^(?:number|percent|[A-Z]{3})$/.test(format)) throw new Error("Unknown number format");
	return { value, format };
}

function leaf(kind: string, take: ReturnType<typeof attributes>["take"], controls: Map<string, Control>): Item {
	const label = take("label");
	if (kind === "plot") {
		const id = identifier(take("x"));
		const control = controls.get(id);
		if (control) {
			if (control.kind !== "range") throw new Error("Only a range can control the horizontal axis");
			return { kind, label, x: control, ...calculation(take, controls) };
		}
		const min = numeric(take("min"));
		const max = numeric(take("max"));
		if (min >= max || !Number.isFinite(max - min)) throw new Error("Invalid plot bounds");
		const x: Axis = { kind: "axis", id, label: take("axis", id), min, max };
		return { kind, label, x, ...calculation(take, new Set([...controls.keys(), id])) };
	}
	if (kind === "stat" || kind === "bar") {
		const { value, format } = calculation(take, controls);
		if (kind === "stat") return { kind, label, value, format };
		const max = numeric(take("max", "100"));
		if (max <= 0) throw new Error("Invalid bar maximum");
		return { kind, label, value, format, max };
	}
	const item = input(kind, label, take);
	if (controls.has(item.id)) throw new Error("Duplicate control");
	controls.set(item.id, item);
	return item;
}

function hasContent(item: Item): boolean {
	if ("children" in item) return item.children.some(hasContent);
	if (item.kind === "text") return !!item.value;
	if (item.kind === "table") return item.rows.length > 0;
	return item.kind !== "diagram" || item.shapes.length > 0;
}

// Only completed tags become visible. A stream may end inside a tag or nested layout.
export function parseAnswer(source: string, streaming = false): AnswerPanel | undefined {
	if (source.length > 16_384) return;
	const stack: (
		| { tag: string; children: Item[] }
		| { tag: "diagram"; picture: Diagram }
		| { tag: "table"; table: Comparison }
		| { tag: "tr"; table: Comparison; row: TableRow }
	)[] = [];
	const panel: AnswerPanel = { title: "", children: [], controls: new Map() };
	let rest = source.trim();
	let count = 0;
	let plots = 0;
	let tables = 0;
	try {
		while (rest) {
			if (++count > 64 || stack.length > 5 || rest[0] !== "<") return;
			const end = rest.indexOf(">");
			if (end < 0 && streaming) break;
			if (end < 0) return;
			const raw = rest.slice(1, end).trimEnd();
			const selfClosing = raw.endsWith("/");
			const tag = /^(\/?)([a-z]+)(?=\s|$)/.exec(selfClosing ? raw.slice(0, -1) : raw);
			if (!tag?.[2]) return;
			const name = tag[2];
			const { take, done } = attributes(raw.slice(tag[0].length, selfClosing ? -1 : undefined).trimEnd());
			rest = rest.slice(end + 1).trimStart();
			if (tag[1]) {
				const open = stack.pop();
				if (selfClosing || open?.tag !== name || ("picture" in open && !open.picture.shapes.length)) return;
				if ("row" in open) {
					if (
						open.row.cells.length !== open.table.columns.length ||
						open.table.rows.some((row) => row.label === open.row.label)
					)
						return;
					open.table.rows.push(open.row);
				} else if ("table" in open && !open.table.rows.length) return;
			} else if (name === "panel") {
				if (panel.title || selfClosing) return;
				panel.title = take("title");
				stack.push({ tag: name, children: panel.children });
			} else {
				const parent = stack.at(-1);
				if (!parent) return;
				if ("row" in parent) {
					if (name !== "cell" || !selfClosing || parent.row.cells.length >= parent.table.columns.length) return;
					parent.row.cells.push(calculation(take, panel.controls));
				} else if ("table" in parent) {
					if (name !== "tr" || selfClosing || parent.table.rows.length >= 12) return;
					stack.push({ tag: "tr", table: parent.table, row: { label: take("label"), cells: [] } });
				} else if ("picture" in parent) {
					if (!selfClosing) return;
					parent.picture.shapes.push(readShape(name, take, panel.controls));
				} else if (name === "table") {
					if (selfClosing || ++tables > 3) return;
					const label = take("label");
					const columns = take("columns")
						.split("|")
						.map((column) => column.trim());
					if (columns.length > 8 || columns.some((column) => !column) || new Set(columns).size !== columns.length)
						return;
					const table: Comparison = {
						kind: "table",
						label,
						columns,
						rowlabel: take("rowlabel", "Option"),
						rows: [],
					};
					parent.children.push(table);
					stack.push({ tag: "table", table });
				} else if (name === "diagram") {
					if (selfClosing || ++plots > 3) return;
					const picture: Diagram = { kind: "diagram", label: take("label"), shapes: [] };
					parent.children.push(picture);
					stack.push({ tag: name, picture });
				} else if (name === "row" || name === "box") {
					if (selfClosing) return;
					const children: Item[] = [];
					parent.children.push({ kind: name, children });
					stack.push({ tag: name, children });
				} else if (name === "text") {
					if (selfClosing) return;
					const stop = rest.indexOf("<");
					if (streaming && (stop < 0 || !rest.startsWith("</text>", stop))) break;
					if (stop < 0 || !rest.startsWith("</text>", stop)) return;
					parent.children.push({ kind: "text", value: text(rest.slice(0, stop).trim()) });
					rest = rest.slice(stop + 7).trimStart();
				} else {
					if (!selfClosing || (name === "plot" && ++plots > 3)) return;
					parent.children.push(leaf(name, take, panel.controls));
				}
			}
			done();
		}
		if (!panel.title || !panel.children.some(hasContent) || (!streaming && stack.length)) return;
		return panel;
	} catch {
		return;
	}
}
