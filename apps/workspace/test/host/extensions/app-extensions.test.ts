import { expectPresent } from "../../../../../test/expect-present.ts";
import { writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createTestHost as setup } from "../../../src/extensions/testing.js";
import { definePlugin, type AppExtension } from "../../../src/extensions/v1.js";
import { agentPorts } from "../../../plugins/execution/server/agent-ports.js";
import { createTomeServer } from "../../../src/http/http-server.js";

it("switches optional services immediately and respects host requirements", async () => {
	const { host, request, dispose } = await setup({
		appExtensions: [{ name: "recorder", requires: ["git"] }],
		disabledApps: ["projects"],
	});
	const change = (name: string, enabled: boolean) => ({ method: "POST", body: JSON.stringify({ name, enabled }) });
	const path = "/api/optional-apps";
	try {
		expect((await fetch(host.url + path, change("notes", false))).status).toBe(401);
		expect(
			(await request(path, { method: "POST", body: JSON.stringify({ name: "notes", enabled: "no" }) })).status,
		).toBe(400);
		for (const name of ["chat", "projects", "git", "approvals", "recorder"]) {
			expect((await request(path, change(name, false))).status).toBe(400);
		}
		expect(await (await request(path, change("notes", false))).json()).toContainEqual(
			expect.objectContaining({ name: "notes", active: false, enabled: false }),
		);
		expect((await (await request("/api/bootstrap")).json()).disabledApps).toEqual([
			"projects",
			"saved-reports",
			"discord",
			"notes",
		]);
		const services = async () =>
			((await (await request("/api/app-services")).json()) as { name: string }[]).map((s) => s.name);
		expect(await services()).not.toContain("notes");
		const agent = expectPresent(await host.db.getAgent("agent-tome"));
		const tools = () => host.runtime.availableTools(agent, false, true);
		expect(await tools()).toContain("preview_app");
		for (const enabled of [false, true]) {
			for (const name of ["preview", "skills"]) {
				const response = await request(path, change(name, enabled));
				expect(response.status).toBe(200);
				expect(await response.json()).toContainEqual(expect.objectContaining({ name, active: enabled, enabled }));
				expect((await services()).includes(name)).toBe(enabled);
			}
			expect((await tools()).includes("preview_app")).toBe(enabled);
			expect((await (await request("/api/bootstrap")).json()).disabledExtensions.includes("skills")).toBe(!enabled);
		}
		const options = { port: 0, dataDir: host.db.dataDir, webDistDir: null };
		await host.close();
		for (const active of [false, true]) {
			const next = await createTomeServer(options);
			try {
				const headers = { "x-tome-token": next.token };
				const data = await (await fetch(`${next.url}/api/bootstrap`, { headers })).json();
				expect(data.disabledApps).toEqual(
					active ? ["saved-reports", "discord"] : ["saved-reports", "discord", "notes"],
				);
				const result = await fetch(next.url + path, { ...change("notes", true), headers });
				expect(await result.json()).toContainEqual(
					expect.objectContaining({ name: "notes", active: true, enabled: true }),
				);
			} finally {
				await next.close();
			}
		}
	} finally {
		await dispose();
	}
});

it("keeps routes and tools on the previous revision if a host switch cannot be saved", async () => {
	const { host, request, dispose } = await setup({ disabledExtensions: ["skills"] });
	const change = async (name: string, enabled: boolean) =>
		request("/api/optional-apps", { method: "POST", body: JSON.stringify({ name, enabled }) });
	try {
		const marker = join(host.db.dataDir, "disabled-app-preview");
		await writeFile(marker, "", { flag: "wx" });
		expect((await change("preview", false)).status).toBe(500);
		expect(await (await request("/api/optional-apps")).json()).toContainEqual(
			expect.objectContaining({ name: "preview", enabled: true, active: true }),
		);
		const agent = await host.db.getAgent("agent-tome");
		if (!agent) throw new Error("Expected default agent.");
		expect(await host.runtime.availableTools(agent, false, true)).toContain("preview_app");
		await rm(marker);
		for (const name of ["skills", "git", "notes"]) {
			for (const enabled of [false, false, true]) {
				expect((await change(name, enabled)).status).toBe(200);
				const data = await (await request("/api/bootstrap")).json();
				expect(data.disabledApps.includes(name)).toBe(!enabled);
				expect(data.disabledExtensions).toContain("skills");
			}
		}
	} finally {
		await dispose();
	}
});
it("starts selected apps, protects contributed routes and disposes each once", async () => {
	const events: string[] = [];
	const demo: AppExtension = {
		name: "sample",
		start() {
			events.push("start");
			return {
				handle({ url, res }) {
					if (url.pathname !== "/api/sample") return false;
					res.end("active");
					return true;
				},
				close() {
					events.push("closed");
				},
			};
		},
	};
	const { host, request, dispose } = await setup({
		appExtensions: [demo],
		disabledApps: ["skills", "backups"],
	});
	try {
		expect((await fetch(`${host.url}/api/sample`)).status).toBe(401);
		expect(await (await request("/api/sample")).text()).toBe("active");
		for (const path of ["skills", "backups"]) expect((await request(`/api/${path}`)).status).toBe(404);
		expect((await request("/api/bootstrap")).status).toBe(200);
		await host.close();
	} finally {
		await dispose();
	}
	expect(events).toEqual(["start", "closed"]);
});
it("rolls back active apps in reverse order when the next fails", async () => {
	const closed: string[] = [];
	const app = (name: string): AppExtension => ({
		name,
		start: () => ({
			close: () => {
				closed.push(name);
			},
		}),
	});
	await expect(
		setup({
			appExtensions: [
				app("a"),
				app("b"),
				{
					name: "c",
					start: () => {
						throw new Error("bad startup");
					},
				},
			],
		}),
	).rejects.toThrow(/bad startup/);
	expect(closed).toEqual(["b", "a"]);
});

it("inherits live project defaults across two levels without granting new tools", async () => {
	const { host, dispose } = await setup({});
	try {
		const base = await host.db.createProject({
			name: "Base",
			instructions: "A",
			modelId: "alpha",
			enabledTools: ["ls", "read"],
		});
		const make = async (parent: string, name: string) => {
			const response = await fetch(`${host.url}/api/projects`, {
				method: "POST",
				headers: { "x-tome-token": host.token, "content-type": "application/json" },
				body: JSON.stringify({ base: parent, name, directory: join(host.db.workspacesDir, name), inherit: true }),
			});
			expect(response.status).toBe(201);
			return response.json();
		};
		const next = await make(base.id, "docs");
		const leaf = await make(next.id, "tutorial");
		await host.db.updateAgent(base.id, {
			instructions: "B",
			modelId: "beta",
			enabledTools: ["ls", "write"],
			allowSubagents: false,
			allowDelegation: false,
			paused: true,
		});
		expect(await host.db.getAgent(leaf.id)).toMatchObject({
			instructions: "B",
			modelId: "beta",
			enabledTools: ["ls"],
		});
		await host.db.updateAgent(next.id, { instructions: "local" });
		expect(await host.db.getAgent(leaf.id)).toMatchObject({
			enabledTools: ["ls"],
			paused: true,
			allowSubagents: false,
			allowDelegation: false,
		});
		await host.db.updateAgent(base.id, {
			instructions: "C",
			enabledTools: ["ls", "read", "write"],
			allowSubagents: true,
			allowDelegation: true,
			paused: false,
		});
		expect(await host.db.getAgent(leaf.id)).toMatchObject({
			enabledTools: ["ls", "read"],
			paused: false,
			allowSubagents: true,
			allowDelegation: true,
		});
		await host.db.updateAgent(next.id, { enabledTools: ["ls"] });
		expect((await host.db.getAgent(leaf.id))?.enabledTools).toEqual(["ls"]);
		expect((await host.db.listAgents()).find((b) => b.id === leaf.id)?.instructions).toBe("local");
		await host.db.updateAgent(next.id, { modelId: "custom" });
		for (const resumeDefaults of ["instructions", "model"]) {
			const response = await fetch(`${host.url}/api/agents/${next.id}`, {
				method: "PATCH",
				headers: { "x-tome-token": host.token, "content-type": "application/json" },
				body: JSON.stringify({ resumeDefaults }),
			});
			expect(response.status).toBe(200);
			expect(await host.db.getAgent(leaf.id)).toMatchObject({
				instructions: "C",
				modelId: resumeDefaults === "model" ? "beta" : "custom",
				enabledTools: ["ls"],
			});
		}
	} finally {
		await dispose();
	}
});
it("starts separate project chats with the chosen folder and copied settings", async () => {
	const { host, dispose } = await setup({});
	try {
		const profile = await host.db.createProject({
			name: "Writer",
			instructions: "Use our glossary.",
			enabledTools: ["ls", "read"],
			toolPolicy: "auto_approve",
		});
		const make = (directory: string) =>
			fetch(`${host.url}/api/projects`, {
				method: "POST",
				headers: { "x-tome-token": host.token, "content-type": "application/json" },
				body: JSON.stringify({ base: profile.id, name: "Manual", directory }),
			});
		expect((await make(".")).status).toBe(400);
		const folder = join(host.db.workspacesDir, "manual");
		const response = await make(folder);
		expect(response.status).toBe(201);
		const project = await response.json();
		expect(project).toMatchObject({
			workspaceDir: folder,
			instructions: profile.instructions,
			enabledTools: ["ls", "read"],
			projectMachine: "",
			toolPolicy: "ask_destructive",
			a2aExposed: false,
		});
		for (let i = 0; i < 2; i++) {
			const chat = await host.runtime.createChannel({ agentId: project.id });
			expect((await host.db.getAgent(chat.agentId, chat.id))?.workspaceDir).toBe(folder);
		}
	} finally {
		await dispose();
	}
});

it("loads a feature's app and agent together and honors host opt-outs", async () => {
	const sample: AppExtension = {
		name: "glossary",
		agent: { name: "glossary", ui: { id: "words", name: "Glossary", views: ["panel"], html: "<p>Terms</p>" } },
		start: () => ({}),
	};
	for (const enabled of [true, false]) {
		const { host, request, dispose } = await setup({
			appExtensions: [sample],
			disabledApps: ["execution", "skills", "connections", "computer", ...(enabled ? [] : ["glossary"])],
		});
		try {
			const views = await (await request("/api/ui-extensions")).json();
			expect(views).toHaveLength(enabled ? 1 : 0);
			const profile = await host.db.getAgent("agent-tome");
			const tools = await host.runtime.availableTools(expectPresent(profile), false);
			expect(tools).toContain("spawn_subagent");
			for (const name of ["save_skill", "computer_read", "a2a_call_agent", "terminal"])
				expect(tools).not.toContain(name);
			for (const path of ["/api/machines", "/.well-known/agent-card.json", "/api/skills", "/api/terminals"])
				expect((await request(path)).status).toBe(404);
		} finally {
			await dispose();
		}
	}
});

it("replaces a bundled service without starting its original routes", async () => {
	const { request, dispose } = await setup({
		appExtensions: [
			{
				name: "skills",
				start: () => ({
					handle: ({ url, res }) => {
						if (url.pathname !== "/api/skills") return false;
						res.end("replacement");
						return true;
					},
				}),
			},
		],
	});
	try {
		expect(await (await request("/api/skills")).text()).toBe("replacement");
		expect((await request("/api/skills/templates/agent-tome")).status).toBe(404);
	} finally {
		await dispose();
	}
});

it("rejects two worker launchers before opening the workspace", async () => {
	const runner = (name: string): AppExtension => ({
		name,
		start: () => ({}),
		launchSession() {
			throw new Error("unexpected launch");
		},
	});
	await expect(setup({ appExtensions: [runner("one"), runner("two")] })).rejects.toThrow(/one session launcher/);
});

it("keeps remote Files and Terminal off the host when a machine is missing", async () => {
	const { host, request, dispose } = await setup({ disabledExtensions: ["machines"] });
	try {
		await expect(
			agentPorts(host.db)(
				{ channel: "private", conversation: 1, machine: "studio", input: { action: "list" } },
				new AbortController().signal,
			),
		).rejects.toThrow("SSH forwarding is disabled.");
		expect((await (await request("/api/machines")).json()).forwards).toEqual([]);
		const project = await host.db.createProject({
			name: "Studio",
			projectMachine: "studio",
			enabledTools: ["remote_command"],
		});
		const base = `/api/computers/${project.id}`;
		const chat = await host.runtime.createChannel({ agentId: "agent-tome" });
		expect((await request(`${base}/files?channelId=${chat.id}`)).status).toBe(404);
		for (const part of ["files", "file?path=notes.txt", "terminal/reset"]) {
			const response =
				part === "terminal/reset"
					? await fetch(`${host.url + base}/${part}`, {
							method: "POST",
							headers: { "x-tome-token": host.token },
						})
					: await request(`${base}/${part}`);
			expect(response.status).toBe(409);
			expect(await response.json()).toMatchObject({ error: "Assigned machine is unavailable." });
		}
	} finally {
		await dispose();
	}
});

it("leaves recall and scheduled work to extensions", async () => {
	const { host, request, dispose } = await setup({});
	try {
		const state = await (await request("/api/bootstrap")).json();
		expect(state).not.toHaveProperty("routines");
		expect(state.settings).not.toHaveProperty("memoryMode");
		expect(state.agents[0].enabledTools).not.toContain("save_memory");
		for (const path of ["/api/memories", "/api/routines"]) expect((await request(path)).status).toBe(404);
		const webhook = await fetch(`${host.url}/api/routines/example/webhook`, { method: "POST" });
		expect(webhook.status).toBe(401);
	} finally {
		await dispose();
	}
});

it("merges independent tool switches across clients without restoring revoked access", async () => {
	const { host, dispose } = await setup({});
	try {
		const profile = await host.db.createProject({
			name: "Shared settings",
			enabledTools: ["read", "write", "edit", "bash"],
		});
		const patch = (changes: unknown, id = profile.id) =>
			fetch(`${host.url}/api/agents/${id}/tools`, {
				method: "PATCH",
				headers: { "x-tome-token": host.token, "content-type": "application/json" },
				body: JSON.stringify(changes),
			});
		const changes = await Promise.all([patch({ write: false }), patch({ bash: false })]);
		expect(changes.map((row) => row.status)).toEqual([200, 200]);
		expect((await host.db.getAgent(profile.id))?.enabledTools).toEqual(["read", "edit"]);
		expect((await patch({ bash: "no" })).status).toBe(400);
		expect((await patch({})).status).toBe(400);
		expect((await patch({ bash: true }, "missing")).status).toBe(404);
		await patch({ edit: false, write: true });
		expect((await host.db.getAgent(profile.id))?.enabledTools).toEqual(["read", "write"]);
	} finally {
		await dispose();
	}
});

it("replaces only compatible services, drains in-flight requests and keeps working after a rejected update", async () => {
	const entered = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const retired: string[] = [];
	function service(label: string): AppExtension {
		return definePlugin({
			name: "echo",
			version: "1",
			requires: ["chat"],
			reload: "live",
			start() {
				if (label === "broken") throw new Error("Missing template");
				return {
					async handle({ url, res }) {
						if (url.pathname !== "/api/echo") return false;
						if (url.search) {
							entered.resolve();
							await release.promise;
						}
						res.end(label);
						return true;
					},
					close() {
						retired.push(label);
					},
				};
			},
		});
	}
	const { host, request, dispose } = await setup({ appExtensions: [service("one")] });
	try {
		expect((await fetch(`${host.url}/api/app-services`)).status).toBe(401);
		const first = request("/api/echo?wait");
		await entered.promise;
		const replacing = host.reloadApp(service("two"));
		await expect.poll(async () => (await request("/api/echo")).text()).toBe("two");
		expect(retired).toEqual([]);
		await expect(host.reloadApp(service("blocked"))).rejects.toThrow(/progress/);
		const blocked = await request("/api/optional-apps", {
			method: "POST",
			body: JSON.stringify({ name: "notes", enabled: false }),
		});
		expect(blocked.status).toBe(409);
		release.resolve();
		expect(await (await first).text()).toEqual("one");
		await replacing;
		expect(retired).toEqual(["one"]);
		await expect(host.reloadApp(service("broken"))).rejects.toThrow(/Missing template/);
		await expect(host.reloadApp({ ...service("three"), requires: ["missing"] })).rejects.toThrow(/requires/);
		await expect(host.reloadApp({ name: "chat" })).rejects.toThrow(/restart/);
		expect(await (await request("/api/echo")).text()).toBe("two");
		expect(await (await request("/api/app-services")).json()).toContainEqual(
			expect.objectContaining({ name: "echo", reload: "live", revision: 2, requires: ["chat"] }),
		);
	} finally {
		release.resolve();
		await dispose();
	}
	expect(retired).toEqual(["one", "two"]);
	await expect(host.reloadApp(service("late"))).rejects.toThrow(/closed/);
});
it("ignores the requirements of disabled services and leaves optional dependencies configurable", async () => {
	const { request, dispose } = await setup({
		appExtensions: [{ name: "recorder", requires: ["skills", "saved-reports"] }],
		disabledApps: ["recorder"],
	});
	try {
		const apps = await (await request("/api/optional-apps")).json();
		expect(apps).toContainEqual(expect.objectContaining({ name: "skills", active: true }));
		expect(apps).toContainEqual(expect.objectContaining({ name: "saved-reports", active: false }));
		expect(await (await request("/api/app-services")).json()).not.toContainEqual(
			expect.objectContaining({ name: "recorder" }),
		);
	} finally {
		await dispose();
	}
});

it("rejects unresolvable service dependencies before opening a host", async () => {
	await expect(setup({ appExtensions: [{ name: "hidden", requires: ["discord"] }] })).rejects.toThrow(
		/Enable the optional plugin.*discord/,
	);
	await expect(setup({ appExtensions: [{ name: "hello", requires: ["absent"] }] })).rejects.toThrow(/absent/);
	await expect(setup({ appExtensions: [{ name: "hello", requires: ["hello"] }] })).rejects.toThrow(/cycle/);
});

it("rejects duplicate, missing and reserved shared services before accepting requests", async () => {
	await expect(setup({ appExtensions: [{ name: "counter" }, { name: "counter" }] })).rejects.toThrow("duplicate");
	await expect(setup({ disabledApps: ["absent"] })).rejects.toThrow("Unknown plugin");
	let closed = 0;
	await expect(
		setup({
			appExtensions: [
				{
					name: "file",
					start: () => ({
						resources: { list: async () => [], read: async () => "" },
						close() {
							closed++;
						},
					}),
				},
			],
		}),
	).rejects.toThrow(/other than file/);
	expect(closed).toBe(1);
});

it("runs the versioned plugin API in an embedded workspace with a host route and an agent panel", async () => {
	const notes = definePlugin({
		name: "sample-notes",
		version: "1.0",
		agent: { ui: { id: "draft", name: "Draft", views: ["panel"], html: "<p>Draft</p>" } },
		start: () => ({
			handle({ url, res }) {
				if (url.pathname !== "/api/draft") return false;
				res.end("draft");
				return true;
			},
		}),
	});
	const { host, request, dispose } = await setup({ appExtensions: [notes] });
	try {
		expect(await (await request("/api/draft")).text()).toBe("draft");
		expect(host.runtime.views.ui).toContainEqual(notes.agent?.ui);
		expect(await (await request("/api/app-services")).json()).toContainEqual(
			expect.objectContaining({ name: notes.name, version: notes.version, apiVersion: 1, revision: 1 }),
		);
	} finally {
		await dispose();
	}
});
it("opens an inherited project independently of unrelated damaged profiles", async () => {
	const { host, dispose } = await setup({});
	try {
		const db = host.db;
		const family = (parentId: string) => ({ parentId, instructions: true, model: true });
		const parent = await db.createProject({
			name: "Studio",
			instructions: "Use local terms",
			enabledTools: ["read"],
		});
		const child = await db.createProject({
			name: "Guide",
			defaults: family(parent.id),
			enabledTools: ["read", "ls"],
		});
		const unrelated = await db.createProject({ name: "Other project" });
		await db.sqlite.run("UPDATE tome_app_agents SET defaults_json = ? WHERE id = ?", "{", unrelated.id);
		expect(await db.getAgent(child.id)).toMatchObject({ instructions: "Use local terms", enabledTools: ["read"] });
		await expect(db.getAgent(unrelated.id)).rejects.toThrow();
		await db.sqlite.run(
			"UPDATE tome_app_agents SET defaults_json = ? WHERE id = ?",
			JSON.stringify(family(child.id)),
			parent.id,
		);
		expect(await db.getAgent(child.id)).toMatchObject({ paused: true, enabledTools: [] });
		await db.sqlite.run(
			"UPDATE tome_app_agents SET defaults_json = ? WHERE id = ?",
			JSON.stringify(family("gone")),
			parent.id,
		);
		expect(await db.getAgent(child.id)).toMatchObject({ paused: true, enabledTools: [] });
	} finally {
		await dispose();
	}
});

it("updates the optional switches when a live service changes its dependencies", async () => {
	const recorder = (version: string, requires: string[]) =>
		definePlugin({
			name: "recorder",
			version,
			requires,
			reload: "live",
			start: () => ({}),
		});
	const { host, request, dispose } = await setup({
		appExtensions: [recorder("1", ["skills"])],
		disabledApps: ["git"],
	});
	const path = "/api/optional-apps";
	const switches = async () => ((await (await request(path)).json()) as { name: string }[]).map((app) => app.name);
	const disable = (name: string) => request(path, { method: "POST", body: JSON.stringify({ name, enabled: false }) });
	try {
		expect(await switches()).not.toContain("skills");
		await expect(host.reloadApp(recorder("2", ["missing"]))).rejects.toThrow(/requires/);
		expect(await switches()).not.toContain("skills");
		await host.reloadApp(recorder("3", ["notes"]));
		const refreshed = await switches();
		expect(refreshed).toContain("skills");
		expect(refreshed).not.toContain("git");
		expect(refreshed).not.toContain("notes");
		expect((await disable("notes")).status).toBe(400);
		expect((await disable("skills")).status).toBe(200);
		await expect(host.reloadApp(recorder("4", ["skills"]))).rejects.toThrow(/requires/);
		expect(await switches()).not.toContain("notes");
		const dataDir = host.db.dataDir;
		await host.close();
		const next = await createTomeServer({
			port: 0,
			webDistDir: null,
			dataDir,
			appExtensions: [recorder("5", ["skills"])],
		});
		try {
			await next.reloadApp(recorder("6", []));
			const result = await fetch(next.url + path, {
				method: "POST",
				headers: { "x-tome-token": next.token },
				body: JSON.stringify({ name: "skills", enabled: false }),
			});
			expect(await result.json()).toContainEqual(expect.objectContaining({ name: "skills", active: false }));
		} finally {
			await next.close();
		}
	} finally {
		await dispose();
	}
});
