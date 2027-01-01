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
		.map((part, index, parts) => {
			if (part === "*" && index === parts.length - 1) return { parameter: "*" };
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

type Entry<T> = { order: number; pattern: string; mounted: T };
class Branch<T> {
	readonly children = new Map<string, Branch<T>>();
	readonly routes: Entry<T>[] = [];
	readonly tails: Entry<T>[] = [];
}

// Empty strings are forbidden as literal components. A parameter matches every child when checking overlaps.
const parameter = "";
export class RouteIndex<P, R extends { path: string; method?: string }> {
	readonly #root = new Branch<MountedRoute<P, R>>();
	#order = 0;

	#find(parts: readonly string[], descendants = false) {
		const matches: Entry<MountedRoute<P, R>>[] = [];
		let branches = [this.#root];
		for (const part of parts) {
			const next: typeof branches = [];
			for (const { children, tails } of branches) {
				matches.push(...tails);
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
		for (let branch = branches.pop(); branch; branch = branches.pop()) {
			matches.push(...branch.routes, ...branch.tails);
			if (descendants) for (const child of branch.children.values()) branches.push(child);
		}
		return matches;
	}
	mount(owner: PluginHttpOwner<P>, base: readonly Segment[], route: R) {
		const path = Object.freeze([...base, ...segments(route.path)].map((part) => Object.freeze(part)));
		const tail = path.at(-1);
		const wildcard = tail && "parameter" in tail && tail.parameter === "*";
		const keys = (wildcard ? path.slice(0, -1) : path).map((part) => ("literal" in part ? part.literal : parameter));
		// Lexicographic order prefers an exact end, a literal, a named component, then the remaining path.
		const pattern = keys.map((key) => (key === parameter ? "1" : "0")).join("") + (wildcard ? "2" : "");
		for (const other of this.#find(keys, wildcard)) {
			if (other.mounted.route.method !== route.method) continue;
			if (other.mounted.owner === owner && owner.http.preferLiteral && pattern !== other.pattern) continue;
			throw new TypeError(`Overlapping HTTP route: ${route.method ?? "WebSocket"} ${route.path}.`);
		}
		let node = this.#root;
		for (const key of keys) {
			let child = node.children.get(key);
			if (!child) {
				child = new Branch();
				node.children.set(key, child);
			}
			node = child;
		}
		const collection = wildcard ? node.tails : node.routes;
		collection.push({ order: this.#order++, pattern, mounted: Object.freeze({ owner, route, segments: path }) });
	}
	match(path: string) {
		if (!path.startsWith("/")) throw new HttpError(400, "Invalid URL path.");
		const parts = path === "/" ? [] : path.slice(1).split("/").map(component);
		const best = new Map<string | undefined, Entry<MountedRoute<P, R>>>();
		for (const match of this.#find(parts)) {
			const key = match.mounted.route.method;
			const current = best.get(key);
			if (!current || match.pattern < current.pattern) best.set(key, match);
		}
		return [...best.values()]
			.sort((a, b) => a.order - b.order)
			.map(({ mounted }) => {
				const params: Record<string, string> = Object.create(null);
				for (const [index, part] of mounted.segments.entries()) {
					if ("parameter" in part)
						params[part.parameter] = part.parameter === "*" ? parts.slice(index).join("/") : (parts[index] ?? "");
				}
				return { mounted, params: Object.freeze(params) };
			});
	}
}
