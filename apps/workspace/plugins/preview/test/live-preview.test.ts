import { expectPresent } from "../../../../../test/expect-present.ts";
import { ChromiumDevTools } from "../../computer/server/chromium-devtools.js";
import { writeFileSync } from "node:fs";
import { EventHub } from "../../../src/http/websocket-events.js";
import { BACKGROUND_CONTEXT, withAbortSignal } from "@tome/kit/context";
import type { ExecutionEnv } from "@tome/environments";
import { followCommand } from "../server/output-watcher.js";
import { previewWrites } from "../server/preview-saves.js";
import { mkdir, readFile, symlink, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createTestHost } from "../../../src/extensions/testing.js";
import { fauxAssistantMessage, fauxToolCall, fauxProvider } from "@tome/ai";
import { expect, it, vi } from "vitest";
import { openEventsWs, startServer, waitFor, scriptCall } from "../../../test/host/fixtures/test-server.js";

it("follows only generated output in its own conversation and rejects stale and linked files", async () => {
	const { server, faux, api } = await startServer();
	const agent = expectPresent(await server.db.getAgent("agent-tome"));
	const chat = await server.runtime.createChannel({ agentId: agent.id, approvalMode: "auto_approve" });
	const other = await server.runtime.createChannel({ agentId: agent.id });
	const path = `/api/channels/${chat.id}/preview`;
	const latest = async () => (await api<{ filename: string; revision: string } | null>(path)).data;
	expect((await api(path)).status).toBe(200);
	expect(await latest()).toBeNull();
	const save = async (name: string, content: string) => {
		faux.setResponses([
			fauxAssistantMessage([fauxToolCall("write", { path: name, content }, { id: crypto.randomUUID() })], {
				stopReason: "toolUse",
			}),
			fauxAssistantMessage("Saved"),
		]);
		await server.runtime.sendMessage(chat.id, { content: "Make a page" });
		await waitFor(async () => ((await server.runtime.isChannelRunning(chat.id)) ? undefined : true), 6000);
	};
	await save("work.txt", "Not a preview");
	expect(await latest()).toBeNull();
	await save(".private/report.html", "Hidden");
	expect(await latest()).toBeNull();
	for (const file of ["budget.xlsx", "report.docx"]) {
		await save(file, "unrendered");
		expect(await latest()).toBeNull();
	}
	await save("binary.html", "partial\0data");
	const binary = expectPresent(await latest());
	expect((await api(`${path}/${binary.revision}`)).status).toBe(422);
	await save("site/index.html", "<p>One</p>");
	const first = expectPresent(await latest());
	expect(first.filename).toBe("index.html");
	expect((await api(`${path}/${first.revision}`)).data).toEqual({ text: "<p>One</p>" });
	expect((await api(`${path.replace(chat.id, other.id)}/${first.revision}`)).status).toBe(404);
	await save("site/index.html", "<p>Two</p>");
	const next = expectPresent(await latest());
	expect(next.revision).not.toBe(first.revision);
	expect((await api(`${path}/${first.revision}`)).status).toBe(404);
	const copy = await fetch(`${server.url + path}/${next.revision}?download=1`, {
		headers: { "x-tome-token": server.token },
	});
	expect(copy.headers.get("content-disposition")).toContain("attachment");
	expect(await copy.text()).toBe("<p>Two</p>");
	const file = join(agent.workspaceDir, "site/index.html");
	await unlink(file);
	await writeFile(join(agent.workspaceDir, "other.html"), "private");
	await symlink(join(agent.workspaceDir, "other.html"), file);
	expect((await api(`${path}/${next.revision}`)).status).toBe(404);
});

it("captures an immediate shell write without publishing an unchanged input", async () => {
	const { server } = await startServer();
	const agent = await server.db.getAgent("agent-tome");
	if (!agent) throw new Error("Missing workspace");
	const root = agent.workspaceDir;
	const events = new EventHub();
	const names: string[] = [];
	events.observe((event) => {
		if (event.type === "preview.updated") names.push(event.path);
	});
	try {
		writeFileSync(join(root, "source.html"), "input");
		await mkdir(join(root, "site"));
		const command = "cp source.html draft.html; cp draft.html 'site/Final page.html'";
		const finish = followCommand({ events }, "test", root, command);
		writeFileSync(join(root, "draft.html"), "output");
		writeFileSync(join(root, "site/Final page.html"), "output");
		finish?.();
		finish?.();
		expect(names).toEqual(["draft.html", "site/Final page.html"]);
	} finally {
		events.close();
	}
});

it("publishes a final edit even when the process exits before its file event arrives", async () => {
	const { server } = await startServer();
	const { workspaceDir } = expectPresent(await server.db.getAgent("agent-tome"));
	const events = new EventHub();
	const revisions: string[] = [];
	events.observe((event) => {
		if (event.type === "preview.updated") revisions.push(event.revision);
	});
	const finish = followCommand({ events }, "test", workspaceDir, "write draft.html");
	try {
		const file = join(workspaceDir, "draft.html");
		writeFileSync(file, "draft");
		await expect.poll(() => revisions.length, { timeout: 5000 }).toBe(1);
		writeFileSync(file, "complete");
		finish();
		expect(new Set(revisions).size).toBe(2);
	} finally {
		finish();
		events.close();
	}
	expect(revisions).toHaveLength(2);
});

it.skipIf(process.platform === "win32")("shows a new shell draft before a running command finishes", async () => {
	const { server, faux, api } = await startServer();
	const chat = await server.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
	const { events, ws } = await openEventsWs(server);
	const url = `/api/channels/${chat.id}/preview`;
	const agent = expectPresent(await server.db.getAgent(chat.agentId));
	await mkdir(join(agent.workspaceDir, "site"));
	const release = () => writeFile(join(agent.workspaceDir, "continue.txt"), "");
	try {
		faux.setResponses([
			fauxAssistantMessage(
				[
					fauxToolCall(
						"bash",
						{
							command:
								"printf '<h1>Draft</h1>' > site/demo.html; while [ ! -f continue.txt ]; do sleep 0.1; done; printf '<h1>Ready</h1>' > site/demo.html",
						},
						{ id: "draft" },
					),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Done"),
		]);
		await server.runtime.sendMessage(chat.id, { content: "Prepare a report" });
		const read = async () => {
			const { data } = await api<{ revision: string } | null>(url);
			return data ? (await api<{ text: string }>(`${url}/${data.revision}`)).data.text : undefined;
		};
		try {
			await waitFor(async () => ((await read()) === "<h1>Draft</h1>" ? true : undefined), 8000);
			expect(await server.runtime.isChannelRunning(chat.id)).toBe(true);
		} finally {
			await release();
		}
		await waitFor(async () => ((await read()) === "<h1>Ready</h1>" ? true : undefined), 4000);
		expect(events.filter((e) => e.type === "preview.updated")).toHaveLength(2);
	} finally {
		ws.close();
	}
});

it.each([
	["preview", "site.html"],
	["computer", "draft.html"],
])("omits disabled %s updates without blocking saves", async (feature, path) => {
	const fixture = await createTestHost({ disabledApps: [feature] });
	const { host } = fixture;
	try {
		const agent = expectPresent(await host.db.getAgent("agent-tome"));
		expect(await host.runtime.availableTools(agent, false, true)).not.toContain("preview_app");
		const model = fauxProvider({ provider: "draft-test", models: [{ id: "model", name: "Draft test" }] });
		host.auth.models.setProvider(model.provider);
		await host.db.updateSettings({ onboardingCompleted: true, defaultProvider: "draft-test", defaultModel: "model" });
		const chat = await host.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
		const { events, ws } = await openEventsWs(host);
		try {
			model.setResponses([
				fauxAssistantMessage([fauxToolCall("write", { path, content: "Saved" }, { id: "save-file" })], {
					stopReason: "toolUse",
				}),
				fauxAssistantMessage("Ready"),
			]);
			await host.runtime.sendMessage(chat.id, { content: "Create a draft" });
			await waitFor(async () => ((await host.runtime.isChannelRunning(chat.id)) ? undefined : true), 6000);
			const agent = expectPresent(await host.db.getAgent("agent-tome"));
			expect(await readFile(join(agent.workspaceDir, path), "utf8")).toBe("Saved");
			expect(events.filter((e) => e.type === "preview.updated")).toEqual([]);
			const response = await fixture.request(`/api/channels/${chat.id}/preview`);
			if (feature === "preview") expect(response.status).toBe(404);
			else expect(await response.json()).toBeNull();
		} finally {
			ws.close();
		}
	} finally {
		await fixture.dispose();
	}
});

it("runs a multi-file page in an isolated viewer and reloads linked assets", async () => {
	const { server, api } = await startServer();
	const agent = expectPresent(await server.db.getAgent("agent-tome"));
	const chat = await server.runtime.createChannel({ agentId: agent.id });
	const other = await server.runtime.createChannel({ agentId: agent.id });
	const path = `/api/channels/${chat.id}/preview/app`;
	const action = (body: unknown) =>
		fetch(server.url + path, {
			method: "POST",
			headers: { "x-tome-token": server.token, "content-type": "application/json" },
			body: JSON.stringify(body),
		});
	await writeFile(join(agent.workspaceDir, "index.html"), '<title>Café</title><script src="/main.js"></script>');
	const js = join(agent.workspaceDir, "main.js");
	await writeFile(
		js,
		`
		document.body || document.documentElement.appendChild(document.createElement("body"));
		document.body.style.height = "3000px";
		document.title += " · 60%";
		addEventListener("click", () => { alert("Dismiss"); document.title = "Clicked"; });
		addEventListener("scroll", () => { if (scrollY > 0) document.title = "Scrolled"; });
	`,
	);
	expect((await action({ action: "start", entry: "../index.html" })).status).toBe(400);
	const start = await action({ action: "start", entry: "index.html" });
	expect(start.status).toBe(200);
	const frame = async () => (await api<{ title: string; image: string; error: string }>(path)).data;
	await expect.poll(async () => (await frame()).title, { timeout: 5000 }).toBe("Café · 60%");
	await expect.poll(async () => (await frame()).image.length).toBeGreaterThan(100);
	expect((await api(path.replace(chat.id, other.id))).status).toBe(404);
	expect((await action({ action: "click", x: 45, y: 45 })).status).toBe(200);
	await expect.poll(async () => (await frame()).title).toBe("Clicked");
	expect((await action({ action: "scroll", x: 45, y: 45, delta: 100 })).status).toBe(200);
	await expect.poll(async () => (await frame()).title).toBe("Scrolled");
	expect((await action({ action: "reload" })).status).toBe(200);
	await expect.poll(async () => (await frame()).title).toBe("Café · 60%");
	await writeFile(js, 'throw new Error("Draft script failure")');
	await expect.poll(async () => (await frame()).error, { timeout: 5000 }).toContain("Draft script failure");
	const original = ChromiumDevTools.prototype.send;
	const send = vi.spyOn(ChromiumDevTools.prototype, "send").mockImplementation(function (
		this: ChromiumDevTools,
		method,
		params,
		timeout,
	) {
		if (method === "Page.reload") return Promise.reject(new Error("Reload rejected"));
		return original.call(this, method, params, timeout);
	});
	try {
		await writeFile(js, 'document.title += " · 70%"');
		await expect.poll(async () => (await frame()).error, { timeout: 3000 }).toMatch(/reload/i);
	} finally {
		send.mockRestore();
	}
	await writeFile(js, 'document.title += " · 75%"');
	await expect.poll(async () => (await frame()).title, { timeout: 5000 }).toBe("Café · 75%");
	expect((await frame()).error).toBe("");
	expect((await action({ action: "stop" })).status).toBe(200);
	expect((await api(path)).status).toBe(404);
});

it("lets a project retry after failed startup and frees its viewer if the development server exits", async () => {
	const { server, api } = await startServer();
	const agent = expectPresent(await server.db.getAgent("agent-tome"));
	const chat = await server.runtime.createChannel({ agentId: agent.id });
	const path = `/api/channels/${chat.id}/preview/app`;
	const act = (action: string, options = {}) =>
		api(path, { method: "POST", body: JSON.stringify({ action, ...options }) });
	const launch = () => act("start", { entry: "package.json" });
	const active = async () => (await api<{ active: boolean }>(`${path}?active=1`)).data.active;
	const file = join(agent.workspaceDir, "package.json");
	for (const invalid of ["{", "{}"]) {
		await writeFile(file, invalid);
		expect((await launch()).status).toBe(400);
	}
	await writeFile(file, JSON.stringify({ scripts: { dev: "node dev.cjs" } }));
	await writeFile(join(agent.workspaceDir, "dev.cjs"), "process.exit(1)");
	expect((await launch()).status).toBe(422);
	expect(await active()).toBe(false);
	await writeFile(
		join(agent.workspaceDir, "dev.cjs"),
		`
 require("node:http").createServer((req,res)=>{
  if(req.url==="/stop"){res.end("bye",()=>process.exit(0));return}
  res.setHeader("content-type","text/html");
  res.end('<title>Ready</title><input autofocus oninput="document.title=this.value"><script>onkeydown=e=>{if(e.key==="Enter")fetch("/stop")}</script>');
 }).listen(+process.env.PORT,process.env.HOST)
 `,
	);
	const retry = await launch();
	expect(retry.status, JSON.stringify(retry.data)).toBe(200);
	expect((await launch()).status).toBe(409);
	const read = async () => (await api<{ title: string; width: number }>(path)).data;
	await expect.poll(async () => (await read()).title, { timeout: 4000 }).toBe("Ready");
	expect((await act("phone")).status).toBe(200);
	expect((await read()).width).toBe(390);
	expect((await act("text", { text: "Reviewed" })).status).toBe(200);
	await expect.poll(async () => (await read()).title).toBe("Reviewed");
	expect((await act("key", { key: "Enter" })).status).toBe(200);
	await expect.poll(active, { timeout: 4000 }).toBe(false);
	expect((await api(path)).status).toBe(404);
}, 20000);

it("cancels a waiting save without delaying other files or writes with Preview disabled", async () => {
	const save = vi.fn<ExecutionEnv["writeFile"]>(async () => ({ ok: true, value: undefined }));
	let enabled = true;
	const waiting = Promise.withResolvers<void>();
	const write = previewWrites(save, () => (enabled ? () => waiting.promise : undefined));
	const stop = new AbortController();
	await write("app.js", "draft", BACKGROUND_CONTEXT);
	const cancelled = write("app.js", "discard", withAbortSignal(stop.signal, BACKGROUND_CONTEXT));
	const independent = write("styles.css", "color", BACKGROUND_CONTEXT);
	enabled = false;
	const direct = write("app.js", "final", BACKGROUND_CONTEXT);
	stop.abort(new Error("Cancelled edit"));
	expect(save.mock.calls.map(([, content]) => content)).toEqual(["draft", "color", "final"]);
	await expect(cancelled).rejects.toThrow("Cancelled edit");
	waiting.resolve();
	await Promise.all([independent, direct]);
	expect(save).toHaveBeenCalledTimes(3);
});

const vite = fileURLToPath(new URL("./bin/vite.js", import.meta.resolve("vite/package.json"))).replaceAll("\\", "/");
const project = JSON.stringify({ scripts: { dev: `node "${vite}"` } });

it("lets a local agent open a development preview and follows its next edit", async () => {
	const { server, faux, api } = await startServer();
	const agent = expectPresent(await server.db.getAgent("agent-tome"));
	const available = (overrides = {}, readOnly = false) =>
		server.runtime.availableTools({ ...agent, ...overrides }, readOnly, true);
	expect(await available()).toContain("preview_app");
	expect(await available({}, true)).not.toContain("preview_app");
	expect(await available({ projectMachine: "remote" })).not.toContain("preview_app");
	expect(await available({ enabledTools: ["preview_app"] })).not.toContain("preview_app");
	const chat = await server.runtime.createChannel({ agentId: agent.id, approvalMode: "auto_approve" });
	const url = `/api/channels/${chat.id}/preview`;
	const site = join(agent.workspaceDir, "site");
	await mkdir(site);
	await writeFile(join(site, "package.json"), project);
	await writeFile(join(site, "index.html"), "<title>Draft</title><h1>One</h1>");
	const act = async (name: string, args: Record<string, string>, id: string) => {
		faux.setResponses([
			fauxAssistantMessage(
				[name === "preview_app" ? scriptCall(name, args, id) : fauxToolCall(name, args, { id })],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Done"),
		]);
		await server.runtime.sendMessage(chat.id, { content: id });
		await waitFor(async () => ((await server.runtime.isChannelRunning(chat.id)) ? undefined : true), 15000);
	};
	await act("preview_app", { entry: "site/package.json" }, "launch");
	expect((await api(url)).data).toMatchObject({ entry: "site/package.json" });
	const title = async () => (await api<{ title: string }>(`${url}/app`)).data.title;
	await expect.poll(title, { timeout: 5000 }).toBe("Draft");
	await act("write", { path: "site/index.html", content: "<title>Published</title><h1>Two</h1>" }, "edit");
	await expect.poll(title, { timeout: 5000 }).toBe("Published");
	await act("preview_app", { entry: "site/package.json" }, "inspect");
	const messages = expectPresent(await server.runtime.getChannelDetail(chat.id)).messages;
	expect(
		messages.flatMap((message) => message.toolCalls ?? []).find((call) => call.id === "inspect")?.result,
	).toContain("Published");
	expect((await api(`${url}/app`, { method: "POST", body: JSON.stringify({ action: "stop" }) })).status).toBe(200);
}, 30000);

it("tracks rapid saves through a live dev server and clears failed updates after recovery", async () => {
	const { server, api, faux } = await startServer();
	const agent = expectPresent(await server.db.getAgent("agent-tome"));
	const chat = await server.runtime.createChannel({ agentId: agent.id, approvalMode: "auto_approve" });
	const path = `/api/channels/${chat.id}/preview/app`;
	const save = (name: string, data: string) => writeFile(join(agent.workspaceDir, name), data);
	await save("package.json", project);
	await save("index.html", '<script type="module" src="/app.js"></script>');
	// Hold one watcher callback so disk writes spaced 65 ms apart can still arrive inside a single batch.
	await save(
		"vite.config.mjs",
		`import { readFileSync } from "node:fs";
		export default { plugins: [{ name: "busy watcher", configureServer(server) {
			let held = false;
			server.watcher.on("raw", (_, name) => {
				if (held || !name?.endsWith("app.js") || !readFileSync("app.js", "utf8").includes('"Second"')) return;
				held = true;
				Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40);
			});
		} }] };`,
	);
	const working = (label: string) =>
		`console.error("Unrelated log"); document.title = "${label}"; if (import.meta.hot) import.meta.hot.accept();`;
	await save("app.js", working("Draft"));
	const launch = await api(path, { method: "POST", body: JSON.stringify({ action: "start", entry: "package.json" }) });
	expect(launch.status).toBe(200);
	const frame = async () => {
		const { data } = await api<{ title: string; error: string }>(path);
		return { title: data.title, error: data.error };
	};
	await expect.poll(frame, { timeout: 5000 }).toEqual({ title: "Draft", error: "" });
	const update = async (...versions: string[]) => {
		faux.setResponses([
			...versions.map((content) =>
				fauxAssistantMessage([fauxToolCall("write", { path: "app.js", content })], { stopReason: "toolUse" }),
			),
			fauxAssistantMessage("Saved"),
		]);
		await server.runtime.sendMessage(chat.id, { content: "Update the dashboard." });
		await waitFor(async () => ((await server.runtime.isChannelRunning(chat.id)) ? undefined : true), 5000);
	};
	await update(working("First"), working("Second"), working("Latest"));
	expect(await readFile(join(agent.workspaceDir, "app.js"), "utf8")).toBe(working("Latest"));
	await expect.poll(frame, { timeout: 3500 }).toEqual({ title: "Latest", error: "" });
	await update("const broken = ;");
	await expect.poll(frame, { timeout: 5000 }).toEqual({ title: "Latest", error: expect.stringMatching(/update/i) });
	await update(working("Fixed"));
	await expect.poll(frame, { timeout: 5000 }).toEqual({ title: "Fixed", error: "" });
	await update('if(import.meta.hot) import.meta.hot.accept(); throw Error("Failed to initialize")');
	await expect.poll(frame, { timeout: 5000 }).toEqual({ title: "Fixed", error: expect.stringMatching(/update/i) });
	await update(working("Ready"));
	await expect.poll(frame, { timeout: 5000 }).toEqual({ title: "Ready", error: "" });
}, 30000);
