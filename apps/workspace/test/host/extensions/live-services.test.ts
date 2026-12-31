import { fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { expect, it } from "vitest";
import { createTestHost } from "../../../src/extensions/testing.js";
import { defineRegistry } from "@tome/kit/registries";
import { definePlugin, type AppExtension } from "../../../src/extensions/v1.js";

it("publishes service, agent and views together, drains old work and discards an invalid candidate", async () => {
	const retired: string[] = [];
	const called: string[] = [];
	const entered = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	function glossary(version: string, name = "read_term"): AppExtension {
		return definePlugin({
			name: "glossary",
			version,
			reload: "live",
			start() {
				return {
					handle({ url, res }) {
						if (url.pathname !== "/api/glossary") return false;
						res.end(version);
						return true;
					},
					close() {
						retired.push(version);
					},
				};
			},
			agent: {
				ui: { id: "glossary", name: "Glossary", views: ["panel"], html: version },
				tools: [
					{
						name,
						description: "Look up a term",
						parameters: Type.Object({}),
						async execute() {
							called.push(version);
							if (version === "v1") {
								entered.resolve();
								await finish.promise;
							}
							return { output: [{ type: "text", text: version }] };
						},
					},
				],
			},
		});
	}
	const { host, request, dispose } = await createTestHost({ appExtensions: [glossary("v1")] });
	const current = async () => ({
		service: await (await request("/api/glossary")).text(),
		tools: host.runtime.extensionTools,
		html: host.runtime.views.ui[0]?.html,
	});
	const run = async () => {
		const provider = fauxProvider();
		host.auth.models.setProvider(provider.provider);
		await host.db.updateSettings({
			defaultProvider: provider.getModel().provider,
			defaultModel: provider.getModel().id,
		});
		const agentId = "agent-tome";
		await host.db.updateAgent(agentId, { enabledTools: ["read_term"] });
		const chat = await host.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
		provider.setResponses([
			fauxAssistantMessage([fauxToolCall("read_term", {})], { stopReason: "toolUse" }),
			fauxAssistantMessage("done"),
		]);
		await host.runtime.sendMessage(chat.id, { content: "Read a term" });
		return chat.id;
	};
	try {
		const first = await run();
		await entered.promise;
		const replacement = host.reloadApp(glossary("v2"));
		await expect.poll(current).toEqual({ service: "v2", tools: ["read_term"], html: "v2" });
		expect(retired).toEqual([]);
		finish.resolve();
		await replacement;
		await expect.poll(() => host.runtime.isChannelRunning(first)).toBe(false);
		await expect(host.reloadApp(glossary("broken", "read"))).rejects.toThrow(/reserved/);
		expect(retired).toEqual(["v1", "broken"]);
		expect(await current()).toEqual({ service: "v2", tools: ["read_term"], html: "v2" });
		await expect(
			host.reloadApp({ name: "glossary", apiVersion: 1, version: "v3", reload: "restart", start: () => ({}) }),
		).rejects.toThrow(/restart/);
		const second = await run();
		await expect.poll(() => host.runtime.isChannelRunning(second)).toBe(false);
		expect(called).toEqual(["v1", "v2"]);
		const services = await (await request("/api/app-services")).json();
		expect(services).toContainEqual(
			expect.objectContaining({ name: "glossary", version: "v2", revision: 2, reload: "live" }),
		);
	} finally {
		finish.resolve();
		await dispose();
	}
	expect(retired).toEqual(["v1", "broken", "v2"]);
});

it("keeps declarative plugin routes under the owner session and follows computed contributions across upgrades", async () => {
	const menu = defineRegistry("launchers", {
		version: 1,
		parse(value: unknown) {
			if (typeof value !== "string") throw new TypeError("Invalid launcher");
			return value;
		},
	});
	const service = (version: string): AppExtension =>
		definePlugin({
			name: "reader",
			version,
			reload: "live",
			start({ objects }) {
				if (!objects) throw Error("missing host");
				const launchers = objects.registry(menu);
				return {
					registries: [menu.item("read", version)],
					http: {
						routes: [
							{
								id: "open",
								path: "/open/:id",
								method: "GET",
								access: "authenticated",
								handle: ({ params, principal }) =>
									Response.json({
										device: !!principal.device,
										id: params.id,
										versions: launchers.getSnapshot().map((item) => item.value),
									}),
							},
							{ id: "status", path: "/", method: "GET", access: "public", handle: () => new Response(version) },
						],
					},
				};
			},
		});
	const { host, request, dispose } = await createTestHost({ appExtensions: [service("1")] });
	try {
		const route = "/api/plugins/reader";
		expect((await fetch(host.url + route)).status).toBe(401);
		expect(await (await request(route)).text()).toBe("1");
		expect(await (await request(`${route}/open/foo`)).json()).toEqual({ device: false, id: "foo", versions: ["1"] });
		expect((await request("/api/plugins/another/open/foo")).status).toBe(404);
		await host.reloadApp(service("2"));
		expect(await (await request(`${route}/open/foo`)).json()).toEqual({ device: false, id: "foo", versions: ["2"] });
	} finally {
		await dispose();
	}
});

it("atomically adds, changes and removes agent contributions with the services that own them", async () => {
	function plugin(name: string, version: string, view?: string): AppExtension {
		return {
			...definePlugin({
				name,
				version,
				reload: "live",
				start() {
					return {
						handle({ url, res }) {
							if (url.pathname !== `/api/${name}`) return false;
							res.end(version);
							return true;
						},
					};
				},
				...(view && { agent: { ui: { id: view, name, views: ["panel"], html: version } } }),
			}),
			toolGroups: ["history"],
		};
	}
	const { host, request, dispose } = await createTestHost({
		appExtensions: [plugin("news", "1", "news"), plugin("draft", "1")],
	});
	try {
		const read = async () => [
			await (await request("/api/news")).text(),
			await (await request("/api/draft")).text(),
			host.runtime.views.ui.map((v) => v.id),
		];
		expect(await read()).toEqual(["1", "1", ["news"]]);
		await expect(host.reloadApp([plugin("news", "2", "same"), plugin("draft", "2", "same")])).rejects.toThrow(
			/duplicate/i,
		);
		expect(await read()).toEqual(["1", "1", ["news"]]);
		await host.reloadApp([plugin("draft", "3", "draft"), plugin("news", "3")]);
		expect(await read()).toEqual(["3", "3", ["draft"]]);
		await host.reloadApp([plugin("draft", "4"), plugin("news", "4", "news")]);
		expect(await read()).toEqual(["4", "4", ["news"]]);
	} finally {
		await dispose();
	}
});

it("keeps conflicting panels at the previous revision while another service updates", async () => {
	const service = (name: string, version: string, id?: string) =>
		definePlugin({
			name,
			version,
			reload: "live",
			...(id && { agent: { ui: { id, name, views: ["panel" as const], html: version } } }),
			start: () => ({
				handle({ url, res }) {
					if (url.pathname !== `/api/${name}`) return false;
					res.end(version);
					return true;
				},
			}),
		});
	const names = ["news", "draft", "clock"];
	const { host, request, dispose } = await createTestHost({
		appExtensions: names.map((name) => service(name, "1", name)),
	});
	const versions = () => Promise.all(names.map(async (name) => (await request(`/api/${name}`)).text()));
	try {
		const updates = [service("news", "2", "same"), service("draft", "2", "same"), service("clock", "2", "clock")];
		await expect(host.reloadApp(updates, { atomic: true })).rejects.toThrow(/duplicate/i);
		expect(await versions()).toEqual(["1", "1", "1"]);
		await expect(host.reloadApp(updates)).rejects.toMatchObject({
			updated: ["clock"],
			failed: [{ plugins: ["news", "draft"] }],
		});
		expect(await versions()).toEqual(["1", "1", "2"]);
		await host.reloadApp([service("news", "3", "draft"), service("draft", "3", "news")]);
		expect(await versions()).toEqual(["3", "3", "2"]);
	} finally {
		await dispose();
	}
});

it("checks role inheritance across all proposed services before switching routes", async () => {
	function service(name: string, version: string, role: string, inherits: string): AppExtension {
		return definePlugin({
			name,
			version,
			reload: "live",
			roles: [{ id: role, label: role, inherits: [inherits] }],
			start: () => ({
				handle({ url, res }) {
					if (url.pathname !== `/api/${name}`) return false;
					res.end(version);
					return true;
				},
			}),
		});
	}
	const { host, request, dispose } = await createTestHost({
		appExtensions: [service("reader", "1", "member", "viewer"), service("author", "1", "writer", "reader:member")],
	});
	const reader = service("reader", "2", "subscriber", "viewer");
	const author = service("author", "2", "writer", "reader:subscriber");
	const read = async () => (await request("/api/reader")).text();
	try {
		await expect(host.reloadApp(reader)).rejects.toThrow(/author:writer.*reader:member/);
		expect(await read()).toBe("1");
		await host.reloadApp([reader, author]);
		expect(await read()).toBe("2");
		await expect(host.reloadApp(service("reader", "3", "subscriber", "author:writer"))).rejects.toThrow(/cycle/);
		expect(await read()).toBe("2");
	} finally {
		await dispose();
	}
});

it("keeps plugin sockets and headers under local owner access and closes retired connections", async () => {
	const { WebSocket } = await import("ws");
	const { once } = await import("node:events");
	const calls: string[] = [];
	const stream = (version: string) =>
		definePlugin({
			name: "updates",
			version,
			reload: "live",
			start: () => ({
				http: {
					authenticate: () => {
						calls.push("unexpected");
						return {};
					},
					responseHeaders: () => ({ "x-updates": version }),
					routes: [
						{
							id: "info",
							path: "/info",
							method: "GET",
							access: "authenticated",
							handle: () => new Response(version),
						},
					],
					sockets: [
						{
							id: "stream",
							path: "/stream/:id",
							authorize: ({ params, principal }) => !principal.device && params.id === "local",
							open({ params, socket }) {
								calls.push(version);
								socket.send(`${params.id} ${version}`);
								const echo = ({ data }: { data: unknown }) => socket.send(String(data));
								socket.addEventListener("message", echo);
								return () => socket.removeEventListener("message", echo);
							},
						},
					],
				},
			}),
		});
	const { host, request, dispose } = await createTestHost({ appExtensions: [stream("one")] });
	const base = `${host.url.replace("http://", "ws://")}/api/plugins/updates/stream`;
	const protocol = [`tome-token.${host.token}`];
	const timeout = () => ({ signal: AbortSignal.timeout(4000) });
	const connect = async (version: string) => {
		const socket = new WebSocket(`${base}/local`, protocol);
		const [message] = await once(socket, "message", timeout());
		expect(String(message)).toBe(`local ${version}`);
		return socket;
	};
	try {
		const denied = new WebSocket(`${base}/local`);
		expect(String((await once(denied, "error", timeout()))[0])).toContain("401");
		const privateFeed = new WebSocket(`${base}/private`, protocol);
		expect(String((await once(privateFeed, "error", timeout()))[0])).toContain("403");
		expect((await request("/api/plugins/updates/info")).headers.get("x-updates")).toBe("one");
		const first = await connect("one");
		const stopped = once(first, "close", timeout());
		await host.reloadApp(stream("two"));
		await stopped;
		expect((await request("/api/plugins/updates/info")).headers.get("x-updates")).toBe("two");
		const second = await connect("two");
		const reply = once(second, "message", timeout());
		second.send("ready");
		expect(String((await reply)[0])).toBe("ready");
		second.close();
		await once(second, "close", timeout());
		expect(calls).toEqual(["one", "two"]);
	} finally {
		await dispose();
	}
});

it("keeps dependent services together when one registration fails and reports the running revisions", async () => {
	const labels = defineRegistry("labels", {
		version: 2,
		parse(value: unknown) {
			if (typeof value !== "string") throw new TypeError("Missing label");
			return value;
		},
	});
	const source = (version: string) =>
		definePlugin({
			name: "source",
			version,
			reload: "live",
			start: () => ({ registries: [labels.item("title", version)] }),
		});
	const reader = (version: string, reject = false) =>
		definePlugin({
			name: "reader",
			version,
			reload: "live",
			requires: ["source"],
			start({ objects }) {
				if (!objects) throw new Error("Missing host.");
				const report = objects.registryReport(labels, {
					consumer: "reader",
					required: [{ plugin: "source", id: "title" }],
				});
				return {
					registries: [
						labels.computed("subtitle", () => {
							if (reject) throw new Error("private");
							return version;
						}),
					],
					handle({ url, res }) {
						if (url.pathname !== "/api/labels") return false;
						res.end(JSON.stringify(report.getSnapshot().items.map((item) => item.value)));
						return true;
					},
				};
			},
		});
	const clock = (version: string) =>
		definePlugin({
			name: "clock",
			version,
			reload: "live",
			start: () => ({
				handle({ url, res }) {
					if (url.pathname !== "/api/clock") return false;
					res.end(version);
					return true;
				},
			}),
		});
	const { host, request, dispose } = await createTestHost({ appExtensions: [source("1"), reader("1"), clock("1")] });
	try {
		await expect(host.reloadApp([source("2"), reader("2", true), clock("2")])).rejects.toMatchObject({
			updated: ["clock"],
			failed: [
				{
					plugins: ["source", "reader"],
					cause: {
						diagnostic: { kind: "registration", plugin: "reader", revision: 2, version: 2, id: "subtitle" },
					},
				},
			],
		});
		expect(await (await request("/api/clock")).text()).toBe("2");
		expect(await (await request("/api/labels")).json()).toEqual(["1", "1"]);
		expect(await (await request("/api/app-services")).json()).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ name: "source", revision: 1 }),
				expect.objectContaining({ name: "reader", revision: 1 }),
				expect.objectContaining({ name: "clock", revision: 2 }),
			]),
		);
		await host.reloadApp([source("2"), reader("2")]);
		expect(await (await request("/api/labels")).json()).toEqual(["2", "2"]);
	} finally {
		await dispose();
	}
});
