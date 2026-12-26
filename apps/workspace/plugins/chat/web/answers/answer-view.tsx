import { useLabels } from "@/lib/language";
import { AnswerDiagram } from "./diagram";
import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { Block, type BlockProps, type CustomRendererProps, StreamdownContext } from "streamdown";
import type { Values } from "./expression";
import { AnswerMemory, AnswerTurn } from "./answer-memory";
import { type AnswerPanel, type Item, parseAnswer } from "./panel";
import { AnswerPlot } from "./plot";
import { display } from "./format";
import "./answer.css";

type FieldProps = {
	values: Values;
	set: (id: string, value: number) => void;
};

function Items({ items, ...fields }: FieldProps & { items: Item[] }) {
	return items.map((item, index) => (
		<Field item={item} key={"id" in item ? item.id : `${item.kind}-${index}`} {...fields} />
	));
}

function Field({ item, values, set }: FieldProps & { item: Item }) {
	switch (item.kind) {
		case "row":
		case "box":
			return (
				<div className={`answer-${item.kind}`}>
					<Items items={item.children} values={values} set={set} />
				</div>
			);
		case "text":
			return <div className="answer-note">{item.value}</div>;
		case "choice":
			return (
				<fieldset className="answer-choice" aria-label={item.label}>
					<span>{item.label}</span>
					<div>
						{item.options.map(({ label, value }) => (
							<button
								key={value}
								type="button"
								aria-pressed={values.get(item.id) === value}
								onClick={() => set(item.id, value)}
							>
								{label}
							</button>
						))}
					</div>
				</fieldset>
			);
		case "range": {
			const current = values.get(item.id) ?? item.value;
			const progress = 100 * ((current - item.min) / (item.max - item.min));
			return (
				<label className="answer-range">
					<span>{item.label}</span>
					<strong>{display(current, "input")}</strong>
					<input
						type="range"
						aria-label={item.label}
						min={item.min}
						max={item.max}
						step={item.step}
						value={current}
						style={{
							backgroundImage: `linear-gradient(to right, var(--answer-ink) ${progress}%,var(--border) ${progress}%)`,
						}}
						onChange={(event) => set(item.id, event.currentTarget.valueAsNumber)}
					/>
				</label>
			);
		}
		case "toggle":
			return (
				<label className="answer-toggle">
					<input
						type="checkbox"
						checked={values.get(item.id) === 1}
						onChange={(event) => set(item.id, Number(event.currentTarget.checked))}
					/>
					{item.label}
				</label>
			);
		case "stat":
			return (
				<div className="answer-stat">
					<span>{item.label}</span>
					<strong>{display(item.value(values), item.format)}</strong>
				</div>
			);
		case "bar": {
			const value = item.value(values);
			return (
				<div className="answer-bar">
					<span>{item.label}</span>
					<strong>{display(value, item.format)}</strong>
					{Number.isFinite(value) && (
						<meter
							min={0}
							max={item.max}
							value={Math.min(item.max, Math.max(0, value))}
							aria-label={item.label}
						/>
					)}
				</div>
			);
		}
		case "diagram":
			return <AnswerDiagram picture={item} values={values} />;
		case "plot":
			return <AnswerPlot plot={item} values={values} set={set} />;
	}
}

function Panel({ panel, storageKey }: { panel: AnswerPanel; storageKey: string }) {
	const t = useLabels();

	const memory = useContext(AnswerMemory);
	const live = useContext(StreamdownContext).isAnimating;
	const attach = useCallback(
		(node: HTMLFieldSetElement | null) => (node ? memory?.attach(storageKey, node, live) : undefined),
		[memory, storageKey, live],
	);
	const [edits, apply] = useState<Values>(() => memory?.get(storageKey) ?? new Map());
	const values = new Map<string, number>();
	for (const [id, item] of panel.controls) values.set(id, edits.get(id) ?? item.value);
	function save(next: Values) {
		apply(next);
		memory?.save(storageKey, next);
	}
	return (
		<fieldset ref={attach} aria-label={panel.title} className="answer-panel">
			<div className="answer-heading">
				<strong>{panel.title}</strong>
				{panel.controls.size > 0 && (
					<button
						type="button"
						onClick={() => save(new Map())}
						disabled={!edits.size}
						aria-label={t("Reset values")}
					>
						{t("Reset")}
					</button>
				)}
			</div>
			<Items items={panel.children} values={values} set={(id, value) => save(new Map(edits).set(id, value))} />
		</fieldset>
	);
}

const BlockNumber = createContext(0);

export function AnswerBlock(props: BlockProps) {
	return (
		<BlockNumber.Provider value={props.index}>
			<Block {...props} />
		</BlockNumber.Provider>
	);
}

export function AnswerView({ code, isIncomplete }: CustomRendererProps) {
	const t = useLabels();

	const turn = useContext(AnswerTurn);
	const index = useContext(BlockNumber);
	const building = useContext(StreamdownContext).isAnimating && isIncomplete;
	const panel = useMemo(() => parseAnswer(code, building), [code, building]);
	if (!panel)
		return building ? (
			<span role="status" className="text-sm text-muted-foreground">
				{t("Building interactive answer…")}
			</span>
		) : (
			<pre className="answer-source">{code}</pre>
		);
	const storageKey = JSON.stringify([turn, index, panel.title]);
	return <Panel panel={panel} key={storageKey} storageKey={storageKey} />;
}
