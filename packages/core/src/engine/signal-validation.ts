import { resolveWakeAt } from "./step-options.ts";
import { isEngineKey } from "./run-record.ts";
import { extractErrorMeta } from "./execution-errors.ts";
import { cloneJson, isRecord, parseJson } from "@tome/spine/json";
import type { EngineJsonValue, SendSignalOptions, SignalSubscription } from "./durable-engine.ts";

/** Validate a named signal before accepting its payload. */
export type SignalValidator<T extends EngineJsonValue = EngineJsonValue> = {
	readonly name: string;
	readonly version?: number;
	parse(value: unknown): T;
};

/** A payload failed validation for the selected signal. */
export class SignalValidationError extends TypeError {
	readonly signal: string;
	readonly key?: string;
	readonly runId?: string;
	constructor(message: string, options: { readonly signal: string; readonly key?: string; readonly runId?: string }) {
		super(message);
		this.name = "SignalValidationError";
		this.signal = options.signal;
		if (options.key !== undefined) this.key = options.key;
		if (options.runId !== undefined) this.runId = options.runId;
	}
}

function declaredVersion(json: string | null, signal: string) {
	if (json === null) return;
	const schemas = parseJson(json);
	if (!Array.isArray(schemas)) throw new TypeError("Invalid stored signal declarations");
	let found: number | undefined;
	for (const item of schemas) {
		if (!isRecord(item) || !isEngineKey(item.name) || !item.name.trim())
			throw new TypeError("Invalid stored signal declaration");
		const version = item.version === undefined ? 1 : item.version;
		if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 1)
			throw new TypeError("Invalid stored signal version");
		if (item.name === signal) {
			if (found !== undefined) throw new TypeError("Duplicate stored signal declaration");
			found = version;
		}
	}
	return found;
}

export function readSubscriptions(value: unknown): SignalSubscription[] {
	if (!Array.isArray(value)) throw new TypeError("Invalid signal subscriptions");
	const entries: readonly unknown[] = value;
	return Array.from(entries, (item) => {
		if (!isRecord(item)) throw new TypeError("Invalid signal subscription");
		const { signal, key } = item;
		if (!isEngineKey(signal) || !isEngineKey(key)) throw new TypeError("Invalid signal subscription");
		return { signal, key };
	});
}

/** Capture the wait targets and absolute deadline before registering a listener or consulting the journal. */
export function snapshotSignalWait(
	stepKey: string,
	targets: readonly SignalSubscription[],
	options?: { readonly deadlineMs?: number },
): { readonly subscriptions: SignalSubscription[]; readonly deadlineMs: number | undefined } {
	const time = options?.deadlineMs;
	const deadlineMs = time === undefined ? undefined : resolveWakeAt(stepKey, time, "waitForSignal");
	const subscriptions = readSubscriptions(targets);
	if (subscriptions.length === 0 && deadlineMs === undefined)
		throw new RangeError(`waitForSignal requires a signal or a deadline for step "${stepKey}"`);
	return { subscriptions, deadlineMs };
}

/** Keep the submitted signal address and data together across an asynchronous lookup. */
export function snapshotSignalOptions<T extends EngineJsonValue>(request: SendSignalOptions<T>): SendSignalOptions<T> {
	const { runId, signal, key, payload, validator, buffer } = request;
	if (!isEngineKey(runId) || !isEngineKey(signal) || !isEngineKey(key))
		throw new TypeError("Signal run ID, name and key must be non-empty Unicode text without NUL");
	return {
		runId,
		signal,
		key,
		payload: cloneJson(payload),
		...(validator && { validator }),
		...(buffer && { buffer }),
	};
}

/** Use the workflow's validator when available. A separate sender must respect the persisted version. */
export function prepareSignal(
	options: SendSignalOptions,
	validators: readonly SignalValidator[] | undefined,
	declarations: string | null,
	copy: (payload: EngineJsonValue) => EngineJsonValue,
): { payload: EngineJsonValue; validated: 0 | 1 } {
	const { signal, key, runId, validator: supplied } = options;
	const context = { signal, key, runId };
	if (supplied && supplied.name !== signal)
		throw new SignalValidationError(`Signal validator "${supplied.name}" does not match signal "${signal}"`, context);
	const registered = validators?.find((candidate) => candidate.name === signal);
	const declared = declaredVersion(declarations, signal);
	const validator = registered ?? supplied;
	if (!validator) {
		if (declared !== undefined)
			throw new SignalValidationError(
				`Signal "${signal}" requires schema validation. Register the workflow or supply its validator.`,
				context,
			);
		return { payload: copy(options.payload), validated: 0 };
	}
	const version = validator.version ?? 1;
	if ((declared !== undefined && declared !== version) || (supplied && (supplied.version ?? 1) !== version)) {
		throw new SignalValidationError(
			`Signal "${signal}" validator version does not match the workflow declaration`,
			context,
		);
	}
	try {
		const payload = copy(validator.parse(copy(options.payload)));
		return { payload, validated: registered || declared !== undefined ? 1 : 0 };
	} catch (error) {
		throw new SignalValidationError(extractErrorMeta(error).message, context);
	}
}
