import type { Static } from "typebox";
import { binaryMethod, type ObjectContract } from "../objects/contract.ts";
import type { ObjectService } from "../objects/service.ts";
import { createLivePublisher, type LivePublisher } from "../transport/live.ts";
import { InvalidChange, type Resource, type ResourceContract } from "../transport/resources.ts";
import { isRecord, parseJson } from "../json.ts";

export class HttpError extends Error {
	readonly status: number;
	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}
export function decodeBody(body: Uint8Array) {
	if (!body.length) return {};
	try {
		return parseJson(new TextDecoder("utf-8", { fatal: true }).decode(body));
	} catch {
		throw new HttpError(400, "Invalid JSON request body.");
	}
}

export type LiveScope = { publisher: LivePublisher; scope: string };
interface Operation {
	method: string;
	url: URL;
	body: () => Promise<unknown>;
}
export async function resourceValue(
	{ method, url, body }: Operation,
	resource: Resource<ResourceContract>,
	live?: LiveScope,
) {
	if (method === "GET") {
		const value = await resource.read();
		const after = url.searchParams.get("live");
		return live && after !== null
			? live.publisher.frame(live.scope, value, after, { text: url.searchParams.get("textEdits") === "1" })
			: value;
	}
	if (method !== "POST") throw new HttpError(405, "Method not allowed.");
	const input = await body();
	try {
		return await resource.change(input);
	} catch (error) {
		if (error instanceof InvalidChange) throw new HttpError(400, error.message);
		throw error;
	}
}

export function objectHandler<P, C extends ObjectContract>(service: ObjectService<P, C>) {
	const publisher = createLivePublisher();
	return async (operation: Operation, signal: AbortSignal, principal: P, key: Static<C["key"]>, scope: string) => {
		signal.throwIfAborted();
		if (!(await service.canRead(principal, key, signal))) throw new HttpError(403, "Object unavailable.");
		signal.throwIfAborted();
		const bound = service.bind(principal, key, () => {});
		try {
			return await resourceValue(
				operation,
				{
					read: () => bound.read(signal),
					change: (input) => {
						if (
							isRecord(input) &&
							typeof input.method === "string" &&
							Object.hasOwn(service.contract.methods, input.method)
						) {
							const method = service.contract.methods[input.method];
							if (method && binaryMethod(method))
								throw new HttpError(400, "Use an object channel for binary methods.");
						}
						return bound.change(input, signal);
					},
				},
				{ publisher, scope: JSON.stringify([scope, key]) },
			);
		} finally {
			await bound.close();
		}
	};
}
