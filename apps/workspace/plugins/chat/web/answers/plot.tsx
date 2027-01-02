import { useLanguage } from "@/lib/language";
import { display } from "./format";
import { useId } from "react";
import type { Values } from "./expression";
import type { Plot } from "./panel";

export function AnswerPlot({
	plot,
	values,
	set,
}: {
	plot: Plot;
	values: Values;
	set: (id: string, value: number) => void;
}) {
	const { t, locale } = useLanguage();

	const id = useId();
	const { x, label, format } = plot;
	const sample = new Map(values);
	const span = x.max - x.min;
	const steps = 80;
	const curve = Array.from({ length: steps + 1 }, (_, index) => {
		sample.set(x.id, x.min + span * (index / steps));
		return plot.value(sample);
	});
	const selected =
		x.kind === "range" ? { at: values.get(x.id) ?? x.value, value: plot.value(values), step: x.step } : undefined;
	const min = Math.min(...curve, selected?.value ?? Infinity);
	const max = Math.max(...curve, selected?.value ?? -Infinity);
	if (!Number.isFinite(max - min))
		return (
			<span className="answer-note">
				{label} {t("is undefined over this range.")}
			</span>
		);
	const tick = (value: number, mode = format) => (
		<span title={display(locale, value, mode)}>{display(locale, value, mode, true)}</span>
	);
	const height = (v: number) => (max === min ? 68 : 128 - 120 * ((v - min) / (max - min)));
	const marker = selected && { ...selected, left: 480 * ((selected.at - x.min) / span), top: height(selected.value) };
	const path = curve.map((v, i) => `${i ? "L" : "M"}${(480 * i) / steps} ${height(v).toFixed(2)}`).join(" ");
	return (
		<figure className="answer-plot" aria-label={label}>
			<figcaption>
				<span>{label}</span>
				{marker && <strong>{display(locale, marker.value, format)}</strong>}
			</figcaption>
			<div className="answer-graph">
				<div aria-hidden={!!marker} className="answer-scale">
					{min === max ? (
						tick(min)
					) : (
						<>
							{tick(max)}
							{tick(min + (max - min) / 2)}
							{tick(min)}
						</>
					)}
				</div>
				<div className="answer-curve">
					<svg aria-hidden="true" viewBox="0 0 480 136" preserveAspectRatio="none" focusable="false">
						<defs>
							<linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
								<stop offset="0%" stopColor="currentColor" stopOpacity=".26" />
								<stop offset="100%" stopColor="currentColor" stopOpacity=".015" />
							</linearGradient>
						</defs>
						<path
							d="M0 8 H480 M0 68 H480 M0 128 H480"
							stroke="currentColor"
							strokeOpacity=".22"
							strokeDasharray="3 4"
							vectorEffect="non-scaling-stroke"
						/>
						<path d={`${path} L480 136 L0 136 Z`} fill={`url(#${id})`} />
						<path
							d={path}
							fill="none"
							stroke="currentColor"
							vectorEffect="non-scaling-stroke"
							strokeWidth="2.25"
							strokeLinejoin="round"
						/>
						{marker && (
							<path
								d={`M${marker.left} ${marker.top} V136`}
								stroke="currentColor"
								strokeDasharray="3 3"
								strokeOpacity=".8"
								vectorEffect="non-scaling-stroke"
							/>
						)}
					</svg>
					{marker && (
						<>
							<span aria-hidden="true" style={{ left: `${marker.left / 4.8}%`, top: `${marker.top / 1.36}%` }} />
							<input
								type="range"
								min={x.min}
								max={x.max}
								value={marker.at}
								step={marker.step}
								aria-label={label}
								aria-valuetext={`${x.label} ${display(locale, marker.at, "input")}, ${display(locale, marker.value, format)}`}
								aria-description={t("From {min} to {max}.", {
									min: display(locale, min, format),
									max: display(locale, max, format),
								})}
								onChange={(event) => set(x.id, event.currentTarget.valueAsNumber)}
							/>
						</>
					)}
				</div>
				<div className="answer-axis">
					{tick(x.min, "input")}
					<span>{x.label}</span>
					{tick(x.max, "input")}
				</div>
			</div>
		</figure>
	);
}
