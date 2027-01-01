import { expect, it, vi } from "vitest";
import { Type } from "typebox";
import { PluginHost } from "@tome/kit/host";
import { definePlugin } from "@tome/kit/plugins";
import {
	defineHttpRoute,
	PluginHttpRouter,
	createPluginHttpHandler,
	type PluginHttpOwner,
	type PluginHttpOptions,
} from "@tome/kit/http/plugins";
import { HttpError } from "@tome/kit/http";

const origin = "https://test.example";
const request = () => new Request(`${origin}/files`);
const options = { origin, authenticate: () => "reader" };
const endpoint = (handle: () => Promise<Response>) =>
	defineHttpRoute<string>({
		id: "list",
		path: "/files",
		method: "GET",
		access: "authenticated",
		handle,
	});

it("leases the chosen middleware revisions until a cross-plugin request and its header callbacks finish", async () => {
	const log: string[] = [];
	const waiting = Promise.withResolvers<void>(),
		release = Promise.withResolvers<void>();
	const logger = (revision: string) =>
		definePlugin<void, never, never, Record<string, unknown>, string>({
			name: "logger",
			version: revision,
			reload: "live",
			start: () => ({
				http: {
					routes: [],
					shared: {
						before: [
							async (call, next) => {
								log.push(`${revision} ${call.plugin}`);
								const response = await next();
								log.push(`${revision} after`);
								return response;
							},
						],
						authenticated: [
							(call, next) => {
								log.push(`${revision} ${call.principal}`);
								return next();
							},
						],
						responseHeaders: () => {
							log.push(`${revision} headers`);
							return { "x-logger": revision, "x-order": "logger" };
						},
					},
				},
				close() {
					log.push(`${revision} closed`);
				},
			}),
		});
	const list = vi.fn(async () => {
		waiting.resolve();
		await release.promise;
		return new Response("files");
	});
	const files = definePlugin<void, never, never, Record<string, unknown>, string>({
		name: "files",
		version: "1",
		start: () => ({ http: { routes: [endpoint(list)], responseHeaders: () => ({ "x-order": "files" }) } }),
	});
	const host = new PluginHost([logger("1"), files]);
	await host.start();
	try {
		const names = ["logger"];
		const fetch = host.http({ ...options, middlewarePlugins: names, responseHeaders: () => ({ "x-order": "host" }) });
		names.length = 0;
		const held = fetch(request());
		await waiting.promise;
		expect(log).toEqual(["1 files", "1 reader"]);
		const change = host.reload(logger("2"));
		await expect.poll(() => host.plugins.find((p) => p.name === "logger")?.version).toBe("2");
		expect(log).not.toContain("1 closed");
		release.resolve();
		const reply = await held;
		await change;
		expect(await reply.text()).toBe("files");
		expect(reply.headers.get("x-order")).toBe("host");
		expect(reply.headers.get("x-logger")).toBe("1");
		expect(log).toEqual(["1 files", "1 reader", "1 after", "1 headers", "1 closed"]);
		log.length = 0;
		expect((await fetch(request())).headers.get("x-logger")).toBe("2");
		log.length = 0;
		expect((await host.http(options)(request())).headers.get("x-logger")).toBeNull();
		expect(log).toEqual([]);
		const missing = host.http({ ...options, middlewarePlugins: ["unavailable"] });
		expect((await missing(request())).status).toBe(503);
		expect(list).toHaveBeenCalledTimes(3);
		expect(() => host.http({ ...options, middlewarePlugins: ["logger", "logger"] })).toThrow();
	} finally {
		release.resolve();
		await host.close();
	}
});

function provider(plugin: string, authenticate: () => unknown): PluginHttpOwner<string> {
	return { plugin, revision: 1, invoke: (work) => work(), http: { routes: [], authenticate } };
}

it("selects both phases of a service once and rejects ambiguous or invalid providers", async () => {
	const service = provider("files", () => undefined);
	const sequence: string[] = [];
	const source: PluginHttpOwner<string> = {
		...service,
		invoke: (work) => {
			sequence.push("enter");
			return work();
		},
		http: {
			routes: [
				endpoint(async () => {
					sequence.push("route");
					return new Response("ok");
				}),
			],
			shared: {
				before: [
					(_, next) => {
						sequence.push("shared");
						return next();
					},
				],
			},
			before: [
				(_, next) => {
					sequence.push("local");
					return next();
				},
			],
		},
	};
	const fetch = createPluginHttpHandler({ ...options, middlewarePlugins: ["files"] }, new PluginHttpRouter([source]));
	expect(await (await fetch(request())).text()).toBe("ok");
	expect(sequence).toEqual(["enter", "shared", "local", "route"]);
	expect(() => new PluginHttpRouter([source, source])).toThrow(/Duplicate HTTP middleware/);
	for (const shared of [null, { before: [0] }, { responseHeaders: false }])
		expect(
			() => new PluginHttpRouter([{ ...service, http: { routes: [], shared: JSON.parse(JSON.stringify(shared)) } }]),
		).toThrow(TypeError);
});

it("only tries the next identity source after a host-approved outage, never an explicit denial or cancellation", async () => {
	const unavailable = new Error("temporarily offline");
	const next = vi.fn(() => "second");
	const identity = vi.fn<() => unknown>(() => {
		throw unavailable;
	});
	const service = provider("session", identity);
	const router = new PluginHttpRouter([
		{ ...service, http: { ...service.http, routes: [endpoint(async () => new Response("ok"))] } },
		provider("fallback", next),
	]);
	const policy = vi.fn((plugin: string, error: unknown) => plugin === "session" && error === unavailable);
	const auth: PluginHttpOptions<string>["authenticate"] = (_request, use) => use(Type.String(), "session", "fallback");
	const fetch = createPluginHttpHandler({ origin, authenticate: auth, retryAuthentication: policy }, router);
	expect((await createPluginHttpHandler({ origin, authenticate: auth }, router)(request())).status).toBe(500);
	expect((await fetch(request())).status).toBe(200);
	expect(next).toHaveBeenCalledOnce();
	identity.mockImplementationOnce(() => {
		throw new Error("configuration failure");
	});
	expect((await fetch(request())).status).toBe(500);
	identity.mockImplementationOnce(() => {
		throw new HttpError(403, "Forbidden");
	});
	expect((await fetch(request())).status).toBe(403);
	identity.mockReturnValueOnce(42);
	expect((await fetch(request())).status).toBe(401);
	const ac = new AbortController();
	identity.mockImplementationOnce(() => {
		ac.abort();
		throw unavailable;
	});
	await expect(fetch(new Request(`${origin}/files`, { signal: ac.signal }))).rejects.toMatchObject({
		name: "AbortError",
	});
	expect(next).toHaveBeenCalledOnce();
	expect(policy).toHaveBeenCalledTimes(2);
});
