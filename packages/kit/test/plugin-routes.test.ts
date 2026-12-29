import { expect, it, vi } from "vitest";
import {
	PluginHttpRouter,
	createPluginSocketHandler,
	createPluginHttpHandler,
	defineHttpRoute,
	type PluginHttpOwner,
} from "@tome/kit/http/plugins";

const origin = "https://app.example";
const options = { origin, authenticate: () => "test" };
function route(id: string, path: string, method = "GET") {
	return defineHttpRoute<string>({
		id,
		path,
		method,
		access: "public",
		handle: ({ params }) => Response.json(params),
	});
}
function owner(routes: PluginHttpOwner<string>["http"]["routes"], basePath = "/"): PluginHttpOwner<string> {
	return { basePath, plugin: "data", revision: 1, invoke: (work) => work(), http: { routes } };
}

it("rejects intersecting routes in either insertion order and admits disjoint parameter paths", () => {
	const patterns = ["a", "b", ":left"].flatMap((left) => ["a", "b", ":right"].map((right) => [left, right]));
	for (const left of patterns)
		for (const right of patterns) {
			const routes = [route("left", `/${left.join("/")}`), route("right", `/${right.join("/")}`)];
			const create = () => new PluginHttpRouter([owner(routes)]);
			const overlap = ["a/a", "a/b", "b/a", "b/b"].some((example) =>
				[left, right].every((parts) =>
					parts.every((part, i) => part.startsWith(":") || example.split("/")[i] === part),
				),
			);
			if (overlap) expect(create).toThrow(/Overlapping/);
			else expect(create).not.toThrow();
		}
});

it("routes at the root and across literal base paths with method order independent of specificity", () => {
	const root = owner([route("home", "/")]);
	const one = owner(
		[route("post", "/:key", "POST"), route("public", "/feed"), route("delete", "/:item", "DELETE")],
		"/api/posts",
	);
	const router = new PluginHttpRouter([root, one]);
	expect(router.match("/", "GET").selected?.mounted.route.id).toBe("home");
	expect(router.match("/api/posts/feed", "GET").allowed).toEqual(["POST", "GET", "DELETE"]);
	expect(router.match("/api/posts/%E2%9C%93", "DELETE").selected?.params).toEqual({ item: "✓" });
	expect(router.match("/api/posts/a%252Fb", "POST").selected?.params).toEqual({ key: "a%2Fb" });
	expect(router.match("/api/missing", "GET").allowed).toEqual([]);
	expect(() => router.match("xapi/posts/feed", "GET")).toThrow(/path/i);
});

it("validates owner, mount and browser policy declarations up front", () => {
	const root = owner([route("home", "/")]);
	for (const candidate of [
		{ ...root, revision: 0 },
		{ ...root, plugin: "" },
		{ ...root, basePath: "/data/:key" },
		{ ...root, http: { ...root.http, sockets: JSON.parse("{}") } },
	])
		expect(() => new PluginHttpRouter([candidate])).toThrow(TypeError);
	for (const path of ["base", "/end/", "/./a", "/a//b"]) {
		expect(() => new PluginHttpRouter([owner([route("home", path)])])).toThrow(TypeError);
	}
	for (const crossOrigin of [{ origins: [] }, { origins: [origin], credentials: JSON.parse("1") }]) {
		expect(() => new PluginHttpRouter([owner([{ ...route("feed", "/feed"), crossOrigin }])])).toThrow(TypeError);
	}
	const router = new PluginHttpRouter([root]);
	expect(() => createPluginHttpHandler({ ...options, responseHeaders: JSON.parse("false") }, router)).toThrow(
		/headers/,
	);
	expect(() => createPluginHttpHandler({ ...options, authenticate: JSON.parse("null") }, router)).toThrow(
		/authentication/,
	);
});

it("handles preflights without optional headers and keeps a closed socket out of plugin code", async () => {
	const open = vi.fn();
	const feed = { ...route("feed", "/feed"), crossOrigin: { origins: ["https://client.example"] } };
	const router = new PluginHttpRouter([
		{ ...owner([feed]), http: { routes: [feed], sockets: [{ id: "channel", path: "/channel", open }] } },
	]);
	const fetch = createPluginHttpHandler(options, router);
	const preflight = (from?: string) =>
		fetch(
			new Request(`${origin}/feed`, {
				method: "OPTIONS",
				headers: { "access-control-request-method": "GET", ...(from && { origin: from }) },
			}),
		);
	expect((await preflight()).status).toBe(403);
	const result = await preflight("https://client.example");
	expect(result.status).toBe(204);
	expect(result.headers.has("access-control-allow-headers")).toBe(false);
	const accept = vi.fn(() => ({
		readyState: 3,
		bufferedAmount: 0,
		send: vi.fn(),
		close: vi.fn(),
		addEventListener: vi.fn(),
		removeEventListener: vi.fn(),
	}));
	const connect = createPluginSocketHandler(options, router);
	expect((await connect(new Request(`${origin}/channel`, { method: "POST" }), accept))?.status).toBe(405);
	await expect(connect(new Request(`${origin}/channel`), accept)).resolves.toBeUndefined();
	expect(accept).toHaveBeenCalledOnce();
	expect(open).not.toHaveBeenCalled();
});

it("reports invalid replies and failed handshakes without sending internal details", async () => {
	const onError = vi.fn();
	const http = owner([{ ...route("bad", "/bad"), handle: () => JSON.parse("null") }]);
	const router = new PluginHttpRouter([
		{ ...http, http: { ...http.http, sockets: [{ id: "connect", path: "/feed", open() {} }] } },
	]);
	const config = { ...options, onError };
	const response = await createPluginHttpHandler(config, router)(new Request(`${origin}/bad`));
	expect(response.status).toBe(500);
	expect(await response.json()).toEqual({ error: "Request failed." });
	expect(onError).toHaveBeenCalledWith(expect.any(TypeError));
	const failed = new Error("upgrade transport closed");
	const socket = await createPluginSocketHandler(config, router)(new Request(`${origin}/feed`), () => {
		throw failed;
	});
	expect(socket?.status).toBe(500);
	expect(await socket?.json()).toEqual({ error: "Request failed." });
	expect(onError).toHaveBeenCalledWith(failed);
});
