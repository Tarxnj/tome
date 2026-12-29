import type { PluginHttpOwner, PluginHttpOptions } from "./plugins.ts";
import { HttpError } from "./resource.ts";

type Segment = { literal: string } | { parameter: string };
type MountedRoute<P, R> = { owner: PluginHttpOwner<P>; route: R; segments: readonly Segment[] };

export function origin(value: string) {
	const url = new URL(value);
	if (!["http:", "https:"].includes(url.protocol) || url.origin !== value)
		throw new TypeError("Expected an HTTP origin without a path or credentials.");
	return value;
}
export function configuredOrigin<P>(options: Pick<PluginHttpOptions<P>, "origin" | "authenticate">) {
	if (typeof options.authenticate !== "function") throw new TypeError("Expected HTTP authentication.");
	return origin(options.origin);
}

export function destination(request: Request, expectedOrigin: string) {
	request.signal.throwIfAborted();
	const url = new URL(request.url);
	if (
		url.origin !== expectedOrigin ||
		(request.headers.has("host") && request.headers.get("host")?.toLowerCase() !== url.host.toLowerCase())
	)
		throw new HttpError(403, "Unexpected destination host.");
	return url;
}

export function segments(path: string): readonly Segment[] {
	if (path === "/") return [];
	if (typeof path !== "string" || !path.startsWith("/") || path.endsWith("/"))
		throw new TypeError("Invalid route path.");
	const parameters = new Set<string>();
	return path
		.slice(1)
		.split("/")
		.map((part) => {
			if (part.startsWith(":")) {
				const name = part.slice(1);
				if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(name) || parameters.has(name))
					throw new TypeError("Invalid or duplicate route parameter.");
				parameters.add(name);
				return { parameter: name };
			}
			if (!/^[a-zA-Z0-9._~-]+$/.test(part) || part === "." || part === "..")
				throw new TypeError("Invalid literal route component.");
			return { literal: part };
		});
}
function component(raw: string) {
	let value: string;
	try {
		value = raw.includes("%") ? decodeURIComponent(raw) : raw;
	} catch {
		throw new HttpError(400, "Malformed URL encoding.");
	}
	if (!value || /[\0/\\]/.test(value)) throw new HttpError(400, "Invalid URL component.");
	return value;
}

class Branch<T> {
	readonly children = new Map<string, Branch<T>>();
	readonly routes: { order: number; mounted: T }[] = [];
}

// Empty strings are forbidden as literal components. A parameter matches every child when checking overlaps.
const parameter = "";
export class RouteIndex<P, R extends { path: string; method?: string }> {
	readonly #root = new Branch<MountedRoute<P, R>>();
	#order = 0;

	#find(parts: readonly string[]) {
		let branches = [this.#root];
		for (const part of parts) {
			const next: typeof branches = [];
			for (const { children } of branches) {
				if (part === parameter) {
					for (const child of children.values()) next.push(child);
				} else {
					const exact = children.get(part);
					const any = children.get(parameter);
					if (exact) next.push(exact);
					if (any) next.push(any);
				}
			}
			branches = next;
			if (!branches.length) break;
		}
		if (branches.length < 2) return branches[0]?.routes ?? [];
		return branches.flatMap((branch) => branch.routes).sort((a, b) => a.order - b.order);
	}
	mount(owner: PluginHttpOwner<P>, base: readonly Segment[], route: R) {
		const path = Object.freeze([...base, ...segments(route.path)].map((part) => Object.freeze(part)));
		const keys = path.map((part) => ("literal" in part ? part.literal : parameter));
		if (this.#find(keys).some(({ mounted }) => mounted.route.method === route.method))
			throw new TypeError(`Overlapping HTTP route: ${route.method ?? "WebSocket"} ${route.path}.`);
		let node = this.#root;
		for (const key of keys) {
			let child = node.children.get(key);
			if (!child) {
				child = new Branch();
				node.children.set(key, child);
			}
			node = child;
		}
		node.routes.push({ order: this.#order++, mounted: Object.freeze({ owner, route, segments: path }) });
	}
	match(path: string) {
		if (!path.startsWith("/")) throw new HttpError(400, "Invalid URL path.");
		const parts = path === "/" ? [] : path.slice(1).split("/").map(component);
		return this.#find(parts).map(({ mounted }) => {
			const params: Record<string, string> = Object.create(null);
			for (const [index, value] of parts.entries()) {
				const part = mounted.segments[index];
				if (part && "parameter" in part) params[part.parameter] = value;
			}
			return { mounted, params: Object.freeze(params) };
		});
	}
}
