export type Values = ReadonlyMap<string, number>;
export type Expression = (inputs: Values) => number;

// Tokens only resolve to numbers, named inputs or these pure math operations.
const unary = new Map<string, (x: number) => number>([
	["abs", Math.abs],
	["cos", Math.cos],
	["sin", Math.sin],
	["round", Math.round],
	["sqrt", Math.sqrt],
]);

export function compileExpression(source: string, names: { has(name: string): boolean }): Expression {
	const tokens = source.match(/[A-Za-z][A-Za-z0-9_]*|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|\*\*|\S/g) ?? [];
	if (!tokens.length || tokens.length > 64) throw new Error("Invalid formula length");
	let index = 0;
	function atom(): Expression {
		const token = tokens[index++];
		if (token === "(") {
			const inner = sum();
			if (tokens[index++] !== ")") throw new Error("Unclosed group");
			return inner;
		}
		if (token && tokens[index] === "(") {
			index++;
			const a = sum();
			if (token === "min" || token === "max") {
				if (tokens[index++] !== ",") throw new Error("Expected two arguments");
				const b = sum();
				if (tokens[index++] !== ")") throw new Error("Expected closing parenthesis");
				const combine = token === "min" ? Math.min : Math.max;
				return (values) => combine(a(values), b(values));
			}
			const fn = unary.get(token);
			if (!fn || tokens[index++] !== ")") throw new Error("Invalid math operation");
			return (values) => fn(a(values));
		}
		if (token === "pi" && !names.has(token)) return () => Math.PI;
		if (token && names.has(token)) return (values) => values.get(token) ?? NaN;
		const number = Number(token);
		if (!Number.isFinite(number)) throw new Error("Expected a number or an earlier input");
		return () => number;
	}
	function power(): Expression {
		const sign = tokens[index];
		if (sign === "-" || sign === "+") {
			index++;
			const operand = power();
			return sign === "-" ? (values) => -operand(values) : operand;
		}
		const base = atom();
		if (tokens[index] !== "**") return base;
		index++;
		const exponent = power();
		return (values) => base(values) ** exponent(values);
	}
	function product(): Expression {
		let left = power();
		while (tokens[index] === "*" || tokens[index] === "/") {
			const op = tokens[index++];
			const a = left;
			const b = power();
			left = op === "*" ? (v) => a(v) * b(v) : (v) => a(v) / b(v);
		}
		return left;
	}
	function sum(): Expression {
		let left = product();
		while (tokens[index] === "+" || tokens[index] === "-") {
			const op = tokens[index++];
			const a = left;
			const b = product();
			left = op === "+" ? (v) => a(v) + b(v) : (v) => a(v) - b(v);
		}
		return left;
	}
	const evaluate = sum();
	if (index !== tokens.length) throw new Error("Unexpected expression token");
	return (values) => {
		const result = evaluate(values);
		return Number.isFinite(result) ? result : NaN;
	};
}
