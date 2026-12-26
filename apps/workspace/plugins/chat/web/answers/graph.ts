import { compileExpression, type Expression } from "./expression.js";

type Tone = "accent" | "ink" | "muted";
type Point = { x: Expression; y: Expression };
export type Shape = { tone: Tone } & (
	| { kind: "line"; x1: Expression; y1: Expression; x2: Expression; y2: Expression }
	| (Point & { kind: "circle" | "dot"; r: Expression })
	| (Point & { kind: "label"; text: string })
);
export type Diagram = { kind: "diagram"; label: string; shapes: Shape[] };

export function readShape(
	kind: string,
	take: (name: string, fallback?: string) => string,
	names: { has(name: string): boolean },
): Shape {
	const tone = take("tone", kind === "label" ? "ink" : "accent");
	if (tone !== "accent" && tone !== "ink" && tone !== "muted") throw new Error("Unknown diagram tone");
	const coordinate = (key: string) => compileExpression(take(key), names);
	if (kind === "line")
		return { kind, tone, x1: coordinate("x1"), y1: coordinate("y1"), x2: coordinate("x2"), y2: coordinate("y2") };
	if (kind !== "circle" && kind !== "dot" && kind !== "label") throw new Error("Unknown diagram shape");
	const x = coordinate("x"),
		y = coordinate("y");
	if (kind === "label") return { kind, tone, x, y, text: take("text") };
	return { kind, tone, x, y, r: coordinate("r") };
}
