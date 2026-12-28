import { NOOP_TELEMETRY_CONTEXT, type SpanOptions, type TelemetrySpan } from "@tome/telemetry";

export interface ContextKey<T> {
	readonly token: symbol;
	readonly valueType?: (value: T) => T;
}

export interface Context {
	readonly abortSignal: AbortSignal | undefined;
	readonly telemetry: TelemetrySpan;
	value<T>(key: ContextKey<T>): T | undefined;
	toString(): string;
}

export function createContextKey<T>(description: string): ContextKey<T> {
	return Object.freeze({ token: Symbol(description) });
}

type Binding = { parent: Context; token: symbol; value?: unknown };
const cancellation = Symbol("objects.abortSignal");
const tracing = Symbol("objects.telemetry");

// Signal and span are public context fields. An embedding application can
// provide them without participating in our key lookup.
class Scope<S extends TelemetrySpan> implements Context {
	readonly #source: string | Binding;
	readonly #signal: AbortSignal | undefined;
	readonly #span: S;
	constructor(source: string | Binding, signal: AbortSignal | undefined, span: S) {
		this.#source = source;
		this.#signal = signal;
		this.#span = span;
	}

	get abortSignal() {
		return this.#signal;
	}
	get telemetry() {
		return this.#span;
	}

	value<T>(key: ContextKey<T>): T | undefined {
		let owner: Context = this;
		while (owner instanceof Scope) {
			const link: string | Binding = owner.#source;
			if (typeof link === "string") return undefined;
			if (key.token === link.token) return link.value as T;
			owner = link.parent;
		}
		return owner.value(key);
	}

	toString(): string {
		const labels: string[] = [];
		let owner: Context | string = this;
		while (owner instanceof Scope) {
			const link: string | Binding = owner.#source;
			if (typeof link === "string") {
				owner = link;
				break;
			}
			labels.push(`.WithValue(${link.token.description ?? "anonymous"})`);
			owner = link.parent;
		}
		return String(owner) + labels.reverse().join("");
	}
}

export const BACKGROUND_CONTEXT: Context = new Scope("[Context BACKGROUND_CONTEXT]", undefined, NOOP_TELEMETRY_CONTEXT);
export const TODO_CONTEXT: Context = new Scope("[Context TODO_CONTEXT]", undefined, NOOP_TELEMETRY_CONTEXT);

export function withContextValue<T>(key: ContextKey<T>, stored: T, parent: Context): Context {
	return new Scope({ parent, token: key.token, value: stored }, parent.abortSignal, parent.telemetry);
}

export function withTelemetry<T extends TelemetrySpan>(
	telemetry: T,
	context: Context,
): Context & { readonly telemetry: T } {
	return new Scope({ parent: context, token: tracing }, context.abortSignal, telemetry);
}

export function traceIn<T>(
	options: SpanOptions,
	fn: (context: Context) => T | Promise<T>,
	context: Context,
): Promise<T> {
	return context.telemetry.startSpan(options, (span) => fn(withTelemetry(span, context)));
}

export function withAbortSignal(signal: AbortSignal, parent: Context): Context {
	const inherited = parent.abortSignal;
	const combined = inherited === undefined ? signal : AbortSignal.any([inherited, signal]);
	return new Scope({ parent, token: cancellation }, combined, parent.telemetry);
}

export function withoutAbortSignal(parent: Context): Context {
	return new Scope({ parent, token: cancellation }, undefined, parent.telemetry);
}

export function withCancel(parent: Context): {
	readonly context: Context;
	readonly cancel: (reason?: unknown) => void;
} {
	const controller = new AbortController();
	return { context: withAbortSignal(controller.signal, parent), cancel: (reason) => controller.abort(reason) };
}

function cancellationError(signal: AbortSignal): Error {
	const reason: unknown = signal.reason;
	return reason instanceof Error ? reason : new DOMException("The operation was aborted", "AbortError");
}

export function awaitWithContext<T>(work: Promise<T>, context: Context): Promise<T> {
	const signal = context.abortSignal;
	if (signal === undefined) return work;
	if (signal.aborted) {
		void work.catch(() => {});
		return Promise.reject(cancellationError(signal));
	}
	return new Promise<T>((resolve, reject) => {
		const aborted = () => reject(cancellationError(signal));
		signal.addEventListener("abort", aborted, { once: true });
		void work.then(
			(result) => {
				signal.removeEventListener("abort", aborted);
				resolve(result);
			},
			(error: unknown) => {
				signal.removeEventListener("abort", aborted);
				reject(error);
			},
		);
	});
}

export { cancellationSource, forwardAbort } from "./cancellation-source.ts";
