import type { BoardColor, BoardShape } from "@tome/shared";

export type Tool = BoardShape["type"] | "hand" | "erase" | "select";
export interface Brush {
	tool: Tool;
	color: BoardColor;
	weight: number;
	fill: "none" | "tint" | "solid";
}

export const keys: Partial<Record<string, Tool>> = {
	v: "select",
	h: "hand",
	p: "pen",
	e: "erase",
	t: "text",
	r: "box",
	o: "ellipse",
	l: "line",
	a: "arrow",
};
