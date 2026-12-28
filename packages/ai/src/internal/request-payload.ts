import type { ProviderRequestOptions } from "../provider-options.ts";
import { raceWithAbortSignal } from "../utils/abort.ts";
import { isRecord } from "./is-record.ts";

export function assertRequestObject(value: unknown): asserts value is Record<string, unknown> {
	if (!isRecord(value)) throw new TypeError("onPayload must return a request object or undefined");
}

export async function requestPayload<Model, Body>(
	options: ProviderRequestOptions<Model> | undefined,
	model: Model,
	body: Body,
): Promise<Body> {
	if (!options?.onPayload) return body;
	const { signal } = options;
	signal?.throwIfAborted();
	const pending = Promise.resolve(options.onPayload(body, model));
	const value = await (signal ? raceWithAbortSignal(pending, signal) : pending);
	if (value === undefined) return body;
	assertRequestObject(value);
	// Each provider SDK owns the fields of its request.
	return value as Body;
}
