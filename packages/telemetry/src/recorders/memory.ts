import type {
	MetricQuery,
	TraceQuery,
	StoredMetric,
	StoredSpan,
	StoredTrace,
	TelemetryStore,
	SpanAttributes,
	SpanLink,
	SpanOptions,
	SpanStatus,
	TelemetryCarrier,
	TelemetryContext,
	TelemetryPropagation,
	TelemetrySpan,
} from "../index.ts";
import type {
	HistogramOptions,
	InstrumentOptions,
	TelemetryCounter,
	TelemetryHistogram,
	TelemetryMetrics,
	TelemetryUpDownCounter,
} from "../metrics.ts";
import { inactiveSpan } from "./noop.ts";
import { attributes } from "./attributes.ts";
import { compareIds } from "./id-order.ts";

export interface RecordedTelemetryEvent {
	readonly name: string;
	readonly attributes: Readonly<SpanAttributes>;
}
export interface RecordedTelemetryLink {
	readonly context: Readonly<TelemetryCarrier>;
	readonly attributes: Readonly<SpanAttributes>;
}
export interface RecordedTelemetryMeasurement {
	readonly kind: "counter" | "upDownCounter" | "histogram";
	readonly name: string;
	readonly description?: string;
	readonly unit?: string;
	readonly boundaries?: readonly number[];
	readonly value: number;
	readonly attributes: Readonly<SpanAttributes>;
	readonly context: Readonly<TelemetryCarrier> | null;
}
export interface RecordedTelemetrySpan {
	readonly id: number;
	readonly parentId: number | null;
	readonly context: Readonly<TelemetryCarrier>;
	readonly parentContext: Readonly<TelemetryCarrier> | null;
	readonly links: readonly RecordedTelemetryLink[];
	readonly name: string;
	readonly attributes: Readonly<SpanAttributes>;
	readonly events: readonly RecordedTelemetryEvent[];
	readonly status: SpanStatus;
	readonly settled: boolean;
	readonly endSequence?: number;
}
type TraceCarrier = TelemetryCarrier & Record<typeof scopeKey | typeof traceKey | typeof spanKey, string>;
type TraceLink = RecordedTelemetryLink & { readonly context: TraceCarrier };
type Recording = {
	startedMs: number;
	clock: number;
	endedMs: number;
	id: number;
	parentId: number | null;
	context: TraceCarrier;
	parentContext: TraceCarrier | null;
	links: TraceLink[];
	name: string;
	attributes: SpanAttributes;
	events: (RecordedTelemetryEvent & { timeMs: number })[];
	status: SpanStatus;
	explicit: boolean;
	settled: boolean;
	endSequence?: number;
};
type Measurement = RecordedTelemetryMeasurement & { intervalMs: number };
type RecordingSink = {
	opened?(record: Recording): void;
	settled?(span: StoredSpan): void;
	measure(record: Measurement): void;
};
type RecorderState = {
	metrics: TelemetryMetrics;
	propagation: TelemetryPropagation;
	scope: string;
	sink: RecordingSink;
	nextSpanId: number;
	nextEndSequence: number;
};
type ParentSpan = { context: TraceCarrier; id: number | null; record?: Recording };
const scopeKey = "tome-memory-scope";
const spanKey = "tome-memory-span";
const traceKey = "tome-memory-trace";
const carriers = new WeakMap<TelemetryContext, TraceCarrier>();
let wallOffset = performance.timeOrigin;

export function telemetryNow(): number {
	const elapsed = performance.now();
	const wall = Date.now();
	// Keep sub-millisecond spacing while following wall-clock changes larger than its rounding noise.
	if (Math.abs(wallOffset + elapsed - wall) > 10) wallOffset = wall - elapsed;
	return Math.round((wallOffset + elapsed) * 1000) / 1000;
}
function linkSnapshot(link: SpanLink): TraceLink | undefined {
	const carrier = carriers.get(link.context);
	return carrier ? { context: { ...carrier }, attributes: attributes(link.attributes) } : undefined;
}
function status(value: SpanStatus): SpanStatus {
	if (value.status === "ok") return { status: "ok" };
	return value.error
		? { status: "error", error: { name: value.error.name, message: value.error.message } }
		: { status: "error" };
}
function failure(error: unknown): SpanStatus {
	const fallback: SpanStatus = { status: "error" };
	try {
		if (!(error instanceof Error)) return fallback;
		const { name, message } = error;
		if (typeof name !== "string" || typeof message !== "string") return fallback;
		return { status: "error", error: { name, message } };
	} catch {
		return fallback;
	}
}
async function start<T>(
	state: RecorderState,
	parent: ParentSpan | undefined,
	options: SpanOptions,
	callback: (span: TelemetrySpan) => T | Promise<T>,
): Promise<T> {
	if (parent?.record?.settled) return inactiveSpan(state.metrics, state.propagation).startSpan(options, callback);
	const name = options.name,
		initialAttributes = attributes(options.attributes);
	const links: TraceLink[] = [];
	for (const link of options.links ?? []) {
		const snapshot = linkSnapshot(link);
		if (snapshot) links.push(snapshot);
	}
	const id = state.nextSpanId++;
	const recording: Recording = {
		startedMs: telemetryNow(),
		clock: performance.now(),
		endedMs: 0,
		id,
		parentId: parent?.id ?? null,
		context: {
			[scopeKey]: state.scope,
			[spanKey]: String(id),
			[traceKey]: parent?.context[traceKey] ?? `${state.scope}:${id}`,
		},
		parentContext: parent ? { ...parent.context } : null,
		links,
		name,
		attributes: initialAttributes,
		events: [],
		status: { status: "ok" },
		explicit: false,
		settled: false,
	};
	state.sink.opened?.(recording);
	const span: TelemetrySpan = {
		metrics: state.metrics,
		propagation: state.propagation,
		startSpan: (child, fn) =>
			start(state, { context: recording.context, id: recording.id, record: recording }, child, fn),
		addLink(link) {
			if (recording.settled) return;
			const snapshot = linkSnapshot(link);
			if (snapshot) recording.links.push(snapshot);
		},
		addEvent(name, values) {
			if (recording.settled) return;
			recording.events.push({
				name,
				timeMs: Math.round((performance.now() - recording.clock) * 1000) / 1000,
				attributes: attributes(values),
			});
		},
		setAttributes(values) {
			if (recording.settled) return;
			recording.attributes = { ...recording.attributes, ...attributes(values) };
		},
		setStatus(value) {
			if (recording.settled) return;
			recording.status = status(value);
			recording.explicit = true;
		},
	};
	carriers.set(span, recording.context);
	try {
		return await callback(span);
	} catch (error) {
		if (!recording.explicit) recording.status = failure(error);
		throw error;
	} finally {
		recording.settled = true;
		recording.endedMs = Math.round((recording.startedMs + performance.now() - recording.clock) * 1000) / 1000;
		recording.endSequence = state.nextEndSequence++;
		state.sink.settled?.(snapshotSpan(recording));
	}
}
function recorder(
	state: RecorderState,
	kind: RecordedTelemetryMeasurement["kind"],
	name: string,
	options?: HistogramOptions,
): (value: number, values?: SpanAttributes, context?: TelemetryContext) => void {
	const description = options?.description;
	const unit = options?.unit;
	const boundaries = kind === "histogram" && options?.boundaries !== undefined ? [...options.boundaries] : undefined;
	const metadata = {
		kind,
		name,
		...(description === undefined ? {} : { description }),
		...(unit === undefined ? {} : { unit }),
		...(boundaries === undefined ? {} : { boundaries }),
	};
	return (value, values, context) => {
		const carrier = context === undefined ? undefined : carriers.get(context);
		state.sink.measure({
			intervalMs: Math.floor(Date.now() / 10000) * 10000,
			...metadata,
			value,
			attributes: attributes(values),
			context: carrier ? { ...carrier } : null,
		});
	};
}
export function tracePage(query: TraceQuery) {
	const limit = query.limit ?? 20;
	if (!Number.isSafeInteger(limit) || limit < 1) throw new TypeError("Trace limit must be a positive integer.");
	return { limit, after: query.cursor === undefined ? undefined : traceCursor(query.cursor) };
}
function traceCursor(cursor: string) {
	let pair: unknown;
	try {
		pair = JSON.parse(cursor);
	} catch {
		throw new TypeError("Invalid trace cursor.");
	}
	if (
		!Array.isArray(pair) ||
		pair.length !== 2 ||
		!(
			(typeof pair[0] === "number" || (typeof pair[0] === "string" && pair[0].trim() !== "")) &&
			Number.isFinite(Number(pair[0]))
		) ||
		typeof pair[1] !== "string"
	)
		throw new TypeError("Invalid trace cursor.");
	return { start: Number(pair[0]), id: pair[1] };
}

function byStart(left: Recording, right: Recording) {
	return left.startedMs - right.startedMs || left.id - right.id;
}

function snapshotSpan(item: Recording): StoredSpan {
	const identity = (carrier: Readonly<TelemetryCarrier>) => `${carrier[scopeKey]}:${carrier[spanKey]}`;
	return {
		id: identity(item.context),
		traceId: item.context[traceKey],
		...(item.parentContext ? { parentId: identity(item.parentContext) } : {}),
		name: item.name,
		startedMs: item.startedMs,
		endedMs: item.endedMs,
		attributes: attributes(item.attributes),
		status: status(item.status),
		events: item.events.map((event) => ({
			name: event.name,
			timeMs: event.timeMs,
			attributes: attributes(event.attributes),
		})),
		links: item.links.map((link) => ({
			traceId: link.context[traceKey],
			spanId: identity(link.context),
			attributes: attributes(link.attributes),
		})),
	};
}

export function snapshotMetric(row: Measurement): StoredMetric {
	return {
		intervalMs: row.intervalMs,
		name: row.name,
		kind: row.kind,
		...(row.unit === undefined ? {} : { unit: row.unit }),
		attributes: attributes(row.attributes),
		count: 1,
		sum: row.value,
		min: row.value,
		max: row.value,
	};
}

export abstract class RecordingContext implements TelemetryContext, TelemetryPropagation, TelemetryMetrics {
	readonly metrics: TelemetryMetrics = this;
	readonly propagation: TelemetryPropagation = this;
	private readonly state: RecorderState;
	protected constructor(sink: RecordingSink) {
		this.state = {
			metrics: this,
			propagation: this,
			scope: crypto.randomUUID(),
			sink,
			nextSpanId: 1,
			nextEndSequence: 1,
		};
	}
	startSpan<T>(options: SpanOptions, callback: (span: TelemetrySpan) => T | Promise<T>): Promise<T> {
		return start(this.state, undefined, options, callback);
	}
	inject(context: TelemetryContext): TelemetryCarrier | undefined {
		const carrier = carriers.get(context);
		return carrier ? { ...carrier } : undefined;
	}
	extract(carrier: TelemetryCarrier | undefined): TelemetryContext {
		const scope = carrier?.[scopeKey],
			span = carrier?.[spanKey],
			trace = carrier?.[traceKey];
		if (
			typeof scope !== "string" ||
			typeof span !== "string" ||
			typeof trace !== "string" ||
			scope.length === 0 ||
			span.length === 0 ||
			trace.length === 0
		)
			return this;
		const context = { [scopeKey]: scope, [spanKey]: span, [traceKey]: trace };
		const parsed = scope === this.state.scope && /^\d+$/.test(span) ? Number(span) : null;
		const id = parsed !== null && Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
		const parent: TelemetryContext = {
			metrics: this,
			propagation: this,
			startSpan: (options, callback) => start(this.state, { context, id }, options, callback),
		};
		carriers.set(parent, context);
		return parent;
	}
	counter(name: string, options?: InstrumentOptions): TelemetryCounter {
		return { add: recorder(this.state, "counter", name, options) };
	}
	upDownCounter(name: string, options?: InstrumentOptions): TelemetryUpDownCounter {
		return { add: recorder(this.state, "upDownCounter", name, options) };
	}
	histogram(name: string, options?: HistogramOptions): TelemetryHistogram {
		return { record: recorder(this.state, "histogram", name, options) };
	}
}

export class InMemoryTelemetryContext extends RecordingContext implements TelemetryStore {
	readonly #spans: Recording[] = [];
	readonly #measurements: Measurement[] = [];
	constructor() {
		super({
			opened: (span) => this.#spans.push(span),
			measure: (item) => this.#measurements.push(item),
		});
	}
	async getTrace(traceId: string): Promise<StoredTrace | undefined> {
		const records = this.#spans.filter((record) => record.settled && record.context[traceKey] === traceId);
		if (!records.length) return;
		return { traceId, spans: records.sort(byStart).map(snapshotSpan) };
	}
	async findTraces(query: TraceQuery = {}): Promise<{ traces: readonly StoredTrace[]; cursor?: string }> {
		const { limit, after } = tracePage(query);
		const filters = Object.entries(query.attributes ?? {});
		const groups = new Map<string, [Recording, ...Recording[]]>();
		for (const row of this.#spans) {
			if (!row.settled) continue;
			const trace = row.context[traceKey];
			const rows = groups.get(trace);
			if (rows) rows.push(row);
			else groups.set(trace, [row]);
		}
		const matches = [];
		for (const [traceId, rows] of groups) {
			rows.sort(byStart);
			const [first] = rows;
			const start = first.startedMs;
			if (after && (start > after.start || (start === after.start && compareIds(traceId, after.id) <= 0))) continue;
			if (query.name !== undefined && first.name !== query.name) continue;
			if (query.startMin !== undefined && start < query.startMin) continue;
			if (query.startMax !== undefined && start > query.startMax) continue;
			if (query.errors && !rows.some((row) => row.status.status === "error")) continue;
			if (filters.length && !rows.some((row) => filters.every(([key, value]) => row.attributes[key] === value)))
				continue;
			matches.push({ traceId, start, rows });
		}
		matches.sort((a, b) => b.start - a.start || compareIds(a.traceId, b.traceId));
		const traces = matches.slice(0, limit).map(({ traceId, rows }) => ({ traceId, spans: rows.map(snapshotSpan) }));
		const last = matches[limit - 1];
		if (matches.length <= limit || !last) return { traces };
		const { start, traceId } = last;
		return { traces, cursor: JSON.stringify([start, traceId]) };
	}
	async findMetrics(query: MetricQuery): Promise<readonly StoredMetric[]> {
		const filters = Object.entries(query.attributes ?? {});
		return this.#measurements
			.filter(
				(row) =>
					row.name === query.name &&
					(query.startMin === undefined || row.intervalMs >= query.startMin) &&
					(query.startMax === undefined || row.intervalMs <= query.startMax) &&
					filters.every(([key, value]) => row.attributes[key] === value),
			)
			.map(snapshotMetric);
	}
	getMetrics(): readonly RecordedTelemetryMeasurement[] {
		return this.#measurements.map(({ intervalMs: _interval, ...item }) => ({
			...item,
			...(item.boundaries === undefined ? {} : { boundaries: [...item.boundaries] }),
			attributes: attributes(item.attributes),
			context: item.context ? { ...item.context } : null,
		}));
	}
	getSpans(): readonly RecordedTelemetrySpan[] {
		return this.#spans.map((item) => ({
			id: item.id,
			parentId: item.parentId,
			context: { ...item.context },
			parentContext: item.parentContext ? { ...item.parentContext } : null,
			links: item.links.map((link) => ({ context: { ...link.context }, attributes: attributes(link.attributes) })),
			name: item.name,
			attributes: attributes(item.attributes),
			events: item.events.map((event) => ({ name: event.name, attributes: attributes(event.attributes) })),
			status: status(item.status),
			settled: item.settled,
			...(item.endSequence === undefined ? {} : { endSequence: item.endSequence }),
		}));
	}
}
