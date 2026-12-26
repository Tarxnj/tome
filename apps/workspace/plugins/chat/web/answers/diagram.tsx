import { useLabels } from "@/lib/language";
import type { Values } from "./expression";
import type { Diagram, Shape } from "./graph";

function valid(...points: number[]) {
	return points.every((point) => Math.abs(point) <= 1024);
}

function draw(shape: Shape, values: Values, key: number) {
	const color =
		shape.tone === "muted"
			? "var(--muted-foreground)"
			: shape.tone === "ink"
				? "var(--foreground)"
				: "var(--answer-ink)";
	if (shape.kind === "line") {
		const x1 = shape.x1(values),
			y1 = shape.y1(values),
			x2 = shape.x2(values),
			y2 = shape.y2(values);
		if (!valid(x1, y1, x2, y2)) return;
		return <line key={key} x1={x1} y1={y1} x2={x2} y2={y2} stroke={color} strokeWidth={2} strokeLinecap="round" />;
	}
	const x = shape.x(values),
		y = shape.y(values);
	if (!valid(x, y)) return;
	if (shape.kind === "label")
		return (
			<text key={key} x={x} y={y} textAnchor="middle" fill={color} fontSize={12}>
				{shape.text}
			</text>
		);
	const radius = shape.r(values);
	if (!valid(radius) || radius < 0) return;
	return (
		<circle
			key={key}
			cx={x}
			cy={y}
			r={radius}
			fill={shape.kind === "dot" ? color : "none"}
			stroke={color}
			strokeWidth={1}
		/>
	);
}

export function AnswerDiagram({ picture, values }: { picture: Diagram; values: Values }) {
	const t = useLabels();

	const elements = picture.shapes.map((shape, key) => draw(shape, values, key));
	if (elements.includes(undefined))
		return (
			<span className="answer-note">
				{picture.label} {t("is out of range.")}
			</span>
		);
	return (
		<figure className="answer-diagram" aria-label={picture.label}>
			<svg viewBox="0 0 320 180" role="img" focusable="false">
				<title>{picture.label}</title>
				{elements}
			</svg>
			<figcaption className="answer-note">{picture.label}</figcaption>
		</figure>
	);
}
