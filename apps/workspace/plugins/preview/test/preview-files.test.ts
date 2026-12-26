import { join } from "node:path";
import * as fsp from "node:fs/promises";
import { afterEach, expect, it, vi } from "vitest";
import { fauxAssistantMessage } from "@tome/ai";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { startServer, scriptCall, waitFor } from "../../../test/host/fixtures/test-server.js";
import { EventHub } from "../../../src/http/websocket-events.js";
import * as assets from "../server/preview-assets.js";
import * as tools from "../server/preview-tool.js";
import { followCommand, publishOutput } from "../server/output-watcher.js";
import { previewApp } from "../server/routes.js";

vi.mock("node:fs/promises", async (original) => ({ ...(await original<typeof fsp>()) }));
afterEach(() => {
	vi.restoreAllMocks();
});

async function fixture() {
	const instance = await startServer();
	const { db, runtime } = instance.server;
	const { id: agentId, workspaceDir: root } = expectPresent(await db.getAgent("agent-tome"));
	const { id } = await runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const entry = "index.html";
	const file = join(root, entry);
	const path = `/api/channels/${id}/preview`;
	await fsp.writeFile(file, "<title>Sun</title>");
	return { ...instance, db, runtime, root, entry, file, id, path };
}

it("refuses linked and missing page inputs", async () => {
	const { db, root, file, entry } = await fixture();
	const page = () => assets.resolvePreviewEntry(db, root, entry);
	await fsp.link(file, join(root, "extra"));
	await expect(page()).rejects.toThrow("Choose an HTML file");
	await fsp.unlink(file);
	await expect(page()).rejects.toThrow("Choose an HTML file");
});

it("rejects a late asset request after the preview is closed", async () => {
	const { db, root } = await fixture();
	const service = assets.servePreviewAssets({ send: vi.fn() }, db, root, vi.fn());
	service.close();
	try {
		await expect(service.load(new URL("http://preview.invalid/index.html"), true)).rejects.toThrow(/closed/i);
	} finally {
		service.close();
	}
});

it.each(["navigate", "close"])("drops an in-flight file when the preview changes (%s)", async (action) => {
	const { db, root } = await fixture();
	const url = new URL("http://preview.invalid/index.html");
	const service = assets.servePreviewAssets({ send: vi.fn() }, db, root, vi.fn());
	try {
		const old = service.load(url);
		const next = action === "close" ? service.close() : service.load(url, true);
		await expect(old).rejects.toThrow(/closed|cleared/i);
		if (next) await expect(next).resolves.toMatchObject({ responseCode: 200 });
	} finally {
		service.close();
	}
});

it("reports a watch capacity issue once and resets the warning when a new page loads", async () => {
	const { db, root } = await fixture();
	const report = vi.fn();
	const service = assets.servePreviewAssets({ send: vi.fn() }, db, root, report);
	try {
		const css = new URL(`http://preview.invalid/${"s/".repeat(101)}main.css`);
		await expect(service.load(css)).rejects.toThrow();
		await expect(service.load(css)).rejects.toThrow();
		expect(report).toHaveBeenCalledExactlyOnceWith(
			"Preview could not watch every file. Reload the page to try again.",
		);
		await expect(service.load(new URL("http://preview.invalid/index.html"), true)).resolves.toMatchObject({
			responseCode: 200,
		});
		await expect(service.load(css)).rejects.toThrow();
		expect(report).toHaveBeenCalledTimes(2);
	} finally {
		service.close();
	}
});

it("reloads when a missing stylesheet appears and watches only the new page after navigation", async () => {
	const { db, root } = await fixture();
	const warn = vi.fn();
	const send = vi.fn().mockRejectedValueOnce(new Error("disconnected")).mockResolvedValue({});
	const service = assets.servePreviewAssets({ send }, db, root, warn);
	const css = join(root, "assets", "main.css");
	try {
		await expect(service.load(new URL("http://preview.invalid/assets/main.css"))).rejects.toThrow();
		await fsp.mkdir(join(root, "assets"));
		await fsp.writeFile(css, "body {}");
		await vi.waitFor(() => expect(warn).toHaveBeenCalledWith(expect.stringContaining("could not reload")));
		expect(send).toHaveBeenCalledWith("Page.reload", { ignoreCache: true });
		const page = await service.load(new URL("http://preview.invalid/index.html"), true);
		expect(Buffer.from(page.body, "base64").toString()).toEqual("<title>Sun</title>");
		send.mockClear();
		await fsp.writeFile(css, "p {}");
		await new Promise((resolve) => setTimeout(resolve, 180));
		expect(send).not.toHaveBeenCalled();
	} finally {
		service.close();
	}
});

it("evicts the oldest draft, refreshes accessed drafts on edit and checks saved revisions on reads", async () => {
	const start = vi.spyOn(previewApp, "start");
	const { root, id, path, entry, file, api } = await fixture();
	const { events } = expectPresent(start.mock.calls[0])[0];
	const first = expectPresent(publishOutput({ events }, id, root, entry));
	const another = "chat-b";
	function emit(channelId: string) {
		events.emit({ type: "preview.updated", channelId, path: entry, revision: first });
	}
	emit(another);
	for (let i = 0; i < 254; i++) emit(`test-${i}`);
	emit(id);
	emit("last");
	expect((await api(`/api/channels/${another}/preview`)).data).toBeNull();
	expect((await api(path)).data).toMatchObject({ revision: first });
	await fsp.writeFile(file, "<title>Later</title>");
	expect((await api(`${path}/${first}`)).status).toBe(404);
});

it("finds an explicitly named file even when its name contains spaces", async () => {
	const { root, id } = await fixture();
	const events = new EventHub();
	const seen: string[] = [];
	events.observe((event) => {
		if (event.type === "preview.updated") seen.push(event.path);
	});
	const stop = followCommand({ events }, id, root, `sh -c 'cp index.html "Final page.html"'`);
	try {
		await fsp.writeFile(join(root, "Final page.html"), "Updated");
		await expect.poll(() => seen, { timeout: 3000 }).toEqual(["Final page.html"]);
	} finally {
		stop();
		events.close();
	}
});

it("tracks exact names in a shared folder and ignores other writers with matching suffixes", async () => {
	const { root, id } = await fixture();
	const events = new EventHub();
	const seen: string[] = [];
	events.observe((event) => {
		if (event.type === "preview.updated") seen.push(event.path);
	});
	await fsp.mkdir(join(root, "nested"));
	const stop = followCommand({ events }, id, root, `sh -c 'cp index.html "nested/Final page.html"'`);
	try {
		await fsp.writeFile(join(root, "page.html"), "unrelated");
		await fsp.writeFile(join(root, "Final page.html"), "another chat's page");
		await fsp.writeFile(join(root, "nested/Final page.html"), "the actual draft");
		stop();
		expect(seen).toEqual(["nested/Final page.html"]);
	} finally {
		stop();
		events.close();
	}
});

it.each([
	'cp a.html site/"New page.html"',
	"cp a.html site/New\\ page.html",
	'sh -lc "cp a.html \\"site/New page.html\\""',
	`python -c 'open("site/New page.html","w")'`,
])("keeps nested paths intact in %s", async (command) => {
	const { root, id } = await fixture();
	await fsp.mkdir(join(root, "site"));
	const events = new EventHub();
	const seen: string[] = [];
	events.observe((event) => {
		if (event.type === "preview.updated") seen.push(event.path);
	});
	const stop = followCommand({ events }, id, root, command);
	try {
		for (const file of ["New page.html", "page.html", "site/New page.html"])
			await fsp.writeFile(join(root, file), "new");
		stop();
		expect(seen).toEqual(["site/New page.html"]);
	} finally {
		stop();
		events.close();
	}
});

it("stops reporting after command completion even if cleanup runs twice", async () => {
	const { root, id, file } = await fixture();
	const events = new EventHub();
	const seen: string[] = [];
	events.observe((event) => {
		if (event.type === "preview.updated") seen.push(event.path);
	});
	const stop = followCommand({ events }, id, root, "write index.html");
	try {
		await fsp.writeFile(file, "first");
		stop();
		await fsp.writeFile(file, "second command");
		stop();
		expect(seen).toEqual(["index.html"]);
	} finally {
		stop();
		events.close();
	}
});

it("does not start the viewer when a tool context turns read only", async () => {
	const build = tools.previewTool;
	const open = vi.fn();
	vi.spyOn(tools, "previewTool").mockImplementation((host) =>
		build(
			{
				...host,
				resolveToolContext: async (api) => {
					const resolved = await host.resolveToolContext(api);
					return { ...resolved, ctx: { ...resolved.ctx, readOnly: true } };
				},
			},
			open,
		),
	);
	const { entry, faux, id, runtime } = await fixture();
	faux.setResponses([
		fauxAssistantMessage([scriptCall("preview_app", { entry }, "show")], { stopReason: "toolUse" }),
		fauxAssistantMessage("Done"),
	]);
	await runtime.sendMessage(id, { content: "Show my work" });
	await waitFor(async () => ((await runtime.isChannelRunning(id)) ? undefined : true), 6000);
	const messages = expectPresent(await runtime.getChannelDetail(id)).messages;
	expect(JSON.stringify(messages.flatMap((message) => message.toolCalls ?? []))).toContain(
		"local chat with command access",
	);
	expect(open).not.toHaveBeenCalled();
});

it("reports cleanup errors without leaving the preview active", async () => {
	const { path, api, entry } = await fixture();
	const serve = assets.servePreviewAssets;
	vi.spyOn(assets, "servePreviewAssets").mockImplementation((...args) => {
		const page = serve(...args);
		return {
			...page,
			close() {
				page.close();
				throw Error("Watcher shutdown failed");
			},
		};
	});

	const action = (body: unknown) => api(`${path}/app`, { method: "POST", body: JSON.stringify(body) });
	expect((await action({ action: "start", entry })).status).toBe(200);
	const remove = fsp.rm;
	vi.spyOn(fsp, "rm").mockImplementation(async (file, options) => {
		await remove(file, options);
		if (String(file).includes("tome-view-")) throw new Error("Failed to confirm deletion");
	});
	const warnings = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	expect((await action({ action: "stop" })).status).toBe(200);
	expect(warnings).toHaveBeenCalledWith("A preview process or watcher could not be stopped.");
	expect(warnings).toHaveBeenCalledWith("Could not remove a temporary preview folder.");
	expect((await api(`${path}/app?active`)).data).toEqual({ active: false });
});
