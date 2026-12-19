import {
	SignalValidationError,
	type EngineJsonValue,
	type SignalSubscription,
	type SignalValidator,
} from "@tome/core/engine";
import { copyJson, type JsonValue } from "@tome/core/json";
import type { Static, TSchema } from "typebox";
import { Compile } from "typebox/compile";

/** A named payload schema that produces typed subscription keys. */
export type SignalDefinition<T extends EngineJsonValue = EngineJsonValue> = SignalValidator<T> & {
	readonly schema: TSchema;
	readonly version: number;
	/** Bind an exact, nonblank key to this signal and its payload type. */
	key(key: string): SignalSubscription<T>;
	check(value: unknown): value is T;
};

/** Define a signal once so senders and waiters share a payload type. */
export function defineSignal<Schema extends TSchema>(options: {
	readonly name: string;
	readonly schema: Schema;
	readonly version?: number;
}): SignalDefinition<Static<Schema> & EngineJsonValue> {
	const name = options.name.trim();
	if (!name) throw new TypeError("Signal name must be a non-empty string");
	const version = options.version ?? 1;
	if (!Number.isSafeInteger(version) || version < 1) {
		throw new RangeError(`Signal version must be a positive integer, got ${version}`);
	}
	const compiled = Compile(options.schema);
	const parse = (value: unknown): Static<Schema> & EngineJsonValue => {
		let normalized: JsonValue;
		try {
			normalized = copyJson(value, { omitUndefinedProperties: true });
		} catch (error) {
			throw new SignalValidationError(
				`Invalid payload for signal "${name}": ${error instanceof Error ? error.message : String(error)}`,
				{ signal: name },
			);
		}
		try {
			const parsed = compiled.Parse(normalized);
			return copyJson(parsed, { omitUndefinedProperties: true }) as Static<Schema> & EngineJsonValue;
		} catch (error) {
			throw new SignalValidationError(
				`Invalid payload for signal "${name}": ${error instanceof Error ? error.message : String(error)}`,
				{ signal: name },
			);
		}
	};
	return Object.freeze({
		name,
		version,
		schema: options.schema,
		key(key: string) {
			if (typeof key !== "string" || !key.trim()) throw new TypeError("Signal key must be a non-empty string");
			return { signal: name, key };
		},
		parse,
		check: (value: unknown): value is Static<Schema> & EngineJsonValue => {
			try {
				const normalized = copyJson(value, { omitUndefinedProperties: true });
				return compiled.Check(normalized);
			} catch {
				return false;
			}
		},
	});
}
