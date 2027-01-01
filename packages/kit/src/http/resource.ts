import type { Static } from "typebox";
import { binaryMethod, type ObjectContract } from "../objects/contract.ts";
import type { BoundObject, ObjectService } from "../objects/service.ts";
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
			? live.publisher.frame(live.scope, value, after, {
					text: url.searchParams.get("textEdits") === "1",
					compact: url.searchParams.get("compactEdits") === "1",
				})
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

export interface ObjectRouteOptions {
	limit: number;
	/** Representation to serve when an older HTTP client sends no version. Defaults to the current contract. */
	defaultVersion?: number;
}

export function objectHandler<P, C extends ObjectContract>(service: ObjectService<P, C>, options: ObjectRouteOptions) {
	if (!Number.isSafeInteger(options.limit) || options.limit < 0) throw new RangeError("Invalid request size limit.");
	const { contract } = service;
	const versions = new Map<string, { contract: ObjectContract; project(current: BoundObject): BoundObject }>();
	versions.set(String(contract.version), { contract, project: (current) => current });
	for (const previous of service.versions ?? []) {
		const older = previous.contract;
		const version = String(older.version);
		if (older.name !== contract.name || older.version >= contract.version || versions.has(version))
			throw new TypeError("Expected distinct previous versions of this object.");
		const project = previous.adaptBinding?.bind(previous);
		if (project) versions.set(version, { contract: older, project });
	}
	const fallback = String(options.defaultVersion ?? service.contract.version);
	if (!versions.has(fallback)) throw new TypeError("Unknown default object version.");
	const publisher = createLivePublisher();
	return async (operation: Operation, signal: AbortSignal, principal: P, key: Static<C["key"]>, scope: string) => {
		signal.throwIfAborted();
		if (!(await service.canRead(principal, key, signal))) throw new HttpError(403, "Object unavailable.");
		signal.throwIfAborted();
		const requested = operation.url.searchParams.getAll("objectVersion");
		const version = requested[0] ?? fallback;
		if (requested.length > 1 || !/^[1-9]\d*$/.test(version) || !Number.isSafeInteger(Number(version)))
			throw new HttpError(400, "Invalid object version.");
		const selected = versions.get(version);
		if (!selected) throw new HttpError(409, "Object version unavailable.");
		const current = service.bind(principal, key, () => {});
		try {
			const bound = selected.project(current);
			return await resourceValue(
				operation,
				{
					read: () => bound.read(signal),
					change: (input) => {
						if (
							isRecord(input) &&
							typeof input.method === "string" &&
							Object.hasOwn(selected.contract.methods, input.method)
						) {
							const method = selected.contract.methods[input.method];
							if (method && binaryMethod(method))
								throw new HttpError(400, "Use an object channel for binary methods.");
						}
						return bound.change(input, signal);
					},
				},
				{ publisher, scope: JSON.stringify([scope, key, version]) },
			);
		} finally {
			await current.close();
		}
	};
}
