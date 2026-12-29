import { useLabels, useLanguage } from "@/lib/language";
import { AnswerDiagram } from "./diagram";
import { createContext, useCallback, useContext, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Block, type BlockProps, type CustomRendererProps, StreamdownContext } from "streamdown";
import type { Values } from "./expression";
import { AnswerMemory, AnswerPanelKey, AnswerTurn } from "./answer-memory";
import { type AnswerPanel, type Item, parseAnswer } from "./panel";
import { AnswerPlot } from "./plot";
import { display } from "./format";
import { AnswerDraft } from "../answer-draft";
import { Button } from "@/components/ui/primitives";
import "./answer.css";

type FieldProps = {
	values: Values;
	set: (id: string, value: number) => void;
};

function NumberField({ item, values, set }: FieldProps & { item: Extract<Item, { kind: "number" }> }) {
	const t = useLabels();
	const memory = useContext(AnswerMemory);
	const key = useContext(AnswerPanelKey);
	const hint = useId();
	const input = useRef<HTMLInputElement>(null);
	const [draft, change] = useState(() => memory?.getDraft(key, item.id) ?? String(values.get(item.id) ?? item.value));
	const [valid, validate] = useState(draft !== "");
	useLayoutEffect(() => {
		const field = input.current;
		validate(!!field && field.value !== "" && field.validity.valid);
	});
	return (
		<label className="answer-number">
			<span>{item.label}</span>
			<input
				ref={input}
				type="number"
				inputMode="decimal"
				autoComplete="off"
				aria-label={item.label}
				data-answer-control={item.id}
				min={item.min}
				max={item.max}
				step={item.step}
				value={draft}
				aria-invalid={!valid || undefined}
				aria-describedby={valid ? undefined : hint}
				onChange={(event) => {
					const input = event.currentTarget;
					if (input.value.length > 64) return;
					change(input.value);
					memory?.saveDraft(key, item.id, input.value);
					if (input.value !== "" && input.validity.valid && Number.isFinite(input.valueAsNumber))
						set(item.id, input.valueAsNumber);
				}}
			/>
			{!valid && (
				<small id={hint} role="status">
					{t(draft === "" ? "Enter a number to update." : "Enter a valid number.")}
				</small>
			)}
		</label>
	);
}

function ComparisonField({ item, values }: { item: Extract<Item, { kind: "table" }>; values: Values }) {
	const { t, locale } = useLanguage();
	const scroll = useRef<HTMLElement>(null);
	const [wide, resize] = useState(false);
	useLayoutEffect(() => {
		const node = scroll.current;
		if (!node) return;
		const update = () => resize(node.scrollWidth > node.clientWidth);
		const observer = new ResizeObserver(update);
		observer.observe(node);
		if (node.firstElementChild) observer.observe(node.firstElementChild);
		update();
		return () => observer.disconnect();
	}, []);
	return (
		<div className="answer-comparison">
			<section className="answer-table-scroll" ref={scroll} aria-label={item.label} tabIndex={wide ? 0 : undefined}>
				<table className="answer-table">
					<caption>{item.label}</caption>
					<thead>
						<tr>
							<th scope="col">{item.rowlabel}</th>
							{item.columns.map((column) => (
								<th scope="col" key={column}>
									{column}
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{item.rows.map((row) => (
							<tr key={row.label}>
								<th scope="row">{row.label}</th>
								{row.cells.map((cell, index) => (
									<td key={item.columns[index]}>{display(locale, cell.value(values), cell.format)}</td>
								))}
							</tr>
						))}
					</tbody>
				</table>
			</section>
			{wide && (
				<div className="answer-table-actions">
					<button
						type="button"
						aria-label={t("Scroll table left")}
						onClick={() => scroll.current?.scrollBy({ left: -scroll.current.clientWidth * 0.75 })}
					>
						<span aria-hidden="true">←</span>
					</button>
					<button
						type="button"
						aria-label={t("Scroll table right")}
						onClick={() => scroll.current?.scrollBy({ left: scroll.current.clientWidth * 0.75 })}
					>
						<span aria-hidden="true">→</span>
					</button>
				</div>
			)}
		</div>
	);
}

function Items({ items, ...fields }: FieldProps & { items: Item[] }) {
	return items.map((item, index) => (
		<Field item={item} key={"id" in item ? item.id : `${item.kind}-${index}`} {...fields} />
	));
}

function Field({ item, values, set }: FieldProps & { item: Item }) {
	const { locale } = useLanguage();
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
		case "number":
			return <NumberField item={item} values={values} set={set} />;
		case "table":
			return item.rows.length ? <ComparisonField item={item} values={values} /> : null;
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
					<strong>{display(locale, current, "input")}</strong>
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
					<strong>{display(locale, item.value(values), item.format)}</strong>
				</div>
			);
		case "bar": {
			const value = item.value(values);
			return (
				<div className="answer-bar">
					<span>{item.label}</span>
					<strong>{display(locale, value, item.format)}</strong>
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
	const { t, locale } = useLanguage();

	const memory = useContext(AnswerMemory);
	const append = useContext(AnswerDraft);
	const live = useContext(StreamdownContext).isAnimating;
	const element = useRef<HTMLFieldSetElement | null>(null);
	const attach = useCallback(
		(node: HTMLFieldSetElement | null) => {
			element.current = node;
			return node ? memory?.attach(storageKey, node, live) : undefined;
		},
		[memory, storageKey, live],
	);
	const [edits, apply] = useState<Values>(() => memory?.get(storageKey) ?? new Map());
	const [reset, resetInputs] = useState(0);
	const [dirty, setDirty] = useState(() =>
		[...panel.controls.keys()].some((id) => memory?.getDraft(storageKey, id) !== undefined),
	);
	const [valid, setValid] = useState(true);
	const values = new Map<string, number>();
	for (const [id, item] of panel.controls) {
		const current = edits.get(id) ?? item.value;
		const usable =
			Number.isFinite(current) &&
			(item.kind === "choice"
				? item.options.some((option) => option.value === current)
				: item.kind === "toggle"
					? current === 0 || current === 1
					: current >= item.min && current <= item.max);
		values.set(id, usable ? current : item.value);
	}
	const validInputs = useCallback((node: HTMLFieldSetElement) => {
		return [...node.querySelectorAll("input")].every(
			(input) => input.validity.valid && (input.type !== "number" || input.value !== ""),
		);
	}, []);
	useLayoutEffect(() => {
		if (element.current) setValid(validInputs(element.current));
	}, [validInputs]);
	const readable = (text: string) =>
		text
			.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ")
			.replace(/[\p{C}\p{Default_Ignorable_Code_Point}]/gu, "")
			.replace(/\s+/gu, " ")
			.trim();
	const title = readable(panel.title);
	const lines = [...panel.controls].flatMap(([id, item]) => {
		const current = values.get(id) ?? item.value;
		const value =
			item.kind === "choice"
				? item.options.find((option) => option.value === current)?.label
				: item.kind === "toggle"
					? t(current ? "On" : "Off")
					: display(locale, current, "input");
		const label = readable(item.label);
		return label && value && readable(value) ? [`${label}: ${readable(value)}`] : [];
	});
	const body = title && lines.length ? `${t("Interactive answer")}: ${title}\n${lines.join("\n")}` : undefined;
	function save(next: Values) {
		apply(next);
		memory?.save(storageKey, next);
	}
	return (
		<fieldset
			ref={attach}
			aria-label={panel.title}
			className="answer-panel"
			onInput={(event) => {
				setDirty(true);
				setValid(validInputs(event.currentTarget));
			}}
		>
			<div className="answer-heading">
				<strong>{panel.title}</strong>
				{panel.controls.size > 0 && (
					<button
						type="button"
						onClick={() => {
							resetInputs((value) => value + 1);
							setDirty(false);
							setValid(true);
							save(new Map());
						}}
						disabled={!edits.size && !dirty}
						aria-label={t("Reset values")}
					>
						{t("Reset")}
					</button>
				)}
			</div>
			<AnswerPanelKey.Provider value={storageKey}>
				<Items
					key={reset}
					items={panel.children}
					values={values}
					set={(id, value) => save(new Map(edits).set(id, value))}
				/>
			</AnswerPanelKey.Provider>
			{append && !live && body && (
				<div className="flex flex-wrap items-center gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
					<span className="min-w-0 flex-[1_1_8rem]">{t("Review these values before sending.")}</span>
					<Button
						type="button"
						size="sm"
						variant="outline"
						className="shrink-0 pointer-coarse:min-h-11"
						disabled={!valid}
						onClick={() => {
							if (element.current && validInputs(element.current)) append(body);
						}}
					>
						{t("Add to draft")}
					</Button>
				</div>
			)}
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
