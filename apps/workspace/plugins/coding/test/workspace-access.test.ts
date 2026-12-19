import { expectPresent } from "../../../../../test/expect-present.ts";
import { writeFileSync, readFileSync, statSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@tome/ai";
import type { ChannelDetail, ChannelSummary, WorkspaceFileEntry, WorkspaceFilePreview } from "@tome/shared";
import { expect, it } from "vitest";

import { startServer, openEventsWs, waitFor, cleanups } from "../../../test/host/fixtures/test-server.js";
it("blocks ~/, file://, and @/ workspace path-jail bypasses on read tool", async () => {
	const { server, faux, api } = await startServer();
	const { ws, events } = await openEventsWs(server);
	cleanups.push(async () => ws.close());

	faux.setResponses([
		fauxAssistantMessage([
			fauxToolCall("read", { path: "~/.tome-workspace/master.key" }, { id: "c-tilde" }),
			fauxToolCall("read", { path: pathToFileURL(server.db.dbPath).href }, { id: "c-fileurl" }),
			fauxToolCall("read", { path: "@/etc/passwd" }, { id: "c-at" }),
		]),
		fauxAssistantMessage([fauxText("All three escape attempts were blocked.")]),
	]);

	const created = await api<{ channel: ChannelSummary }>("/api/channels", {
		method: "POST",
		body: JSON.stringify({ agentId: "agent-tome", message: "Test path jail bypasses" }),
	});
	expect(created.status).toBe(201);
	await waitFor(() => events.find((e) => e.type === "stream.end" && e.channelId === created.data.channel.id));

	const detail = await api<ChannelDetail>(`/api/channels/${created.data.channel.id}`);
	const tools = detail.data.messages.flatMap((m) => m.toolCalls ?? []);
	for (const id of ["c-tilde", "c-fileurl", "c-at"]) {
		const tc = tools.find((t) => t.id === id);
		expect(tc?.isError).toBe(true);
		expect(tc?.result).toMatch(/outside|forbidden/i);
	}
});

it("lists and previews workspace files safely while blocking path traversal and non-dir listings", async () => {
	const { server, api } = await startServer();
	const agent = expectPresent(await server.db.getAgent("agent-tome"));
	writeFileSync(join(agent.workspaceDir, "notes.md"), "# Hello Workspace\nLine 2\n");
	writeFileSync(join(agent.workspaceDir, "bin.dat"), Buffer.from([0x00, 0x01, 0x02, 0xff]));

	const listRes = await api<{ path: string; entries: WorkspaceFileEntry[] }>("/api/computers/agent-tome/files");
	expect(listRes.status).toBe(200);
	expect(listRes.data.entries.some((e) => e.name === "notes.md")).toBe(true);

	const listFileErr = await api("/api/computers/agent-tome/files?path=notes.md");
	expect(listFileErr.status).toBe(400);
	const root = "/api/computers/agent-tome/";
	expect((await api(`${root}files?path=..`)).status).toBe(400);
	expect((await api(`${root}files?path=missing`)).status).toBe(404);
	expect((await api(`${root}file?path=missing`)).status).toBe(404);
	expect((await api(`${root}file?path=.`)).status).toBe(400);

	const previewRes = await api<WorkspaceFilePreview>("/api/computers/agent-tome/file?path=notes.md");
	expect(previewRes.status).toBe(200);
	expect(previewRes.data.isBinary).toBe(false);
	expect(previewRes.data.content).toContain("Hello Workspace");

	const binRes = await api<WorkspaceFilePreview>("/api/computers/agent-tome/file?path=bin.dat");
	expect(binRes.status).toBe(200);
	expect(binRes.data.isBinary).toBe(true);
	expect(binRes.data.content).toBeNull();

	const escapeRes = await api("/api/computers/agent-tome/file?path=../../etc/passwd");
	expect(escapeRes.status).toBe(400);
});

it("saves reviewed local text and refuses stale, binary, linked and oversized changes", async () => {
	const { server, api } = await startServer();
	const { workspaceDir } = expectPresent(await server.db.getAgent("agent-tome"));
	const file = join(workspaceDir, "edit.ts");
	writeFileSync(file, "first\r\n", { mode: 0o755 });
	const originalMode = statSync(file).mode;
	const url = "/api/computers/agent-tome/file?path=";
	const preview = await api<WorkspaceFilePreview>(`${url}edit.ts`);
	const save = (path: string, content = "second\r\n") =>
		api(url + path, { method: "PATCH", body: JSON.stringify({ version: preview.data.version, content }) });
	expect((await save("edit.ts")).status).toBe(200);
	expect(readFileSync(file, "utf8")).toBe("second\r\n");
	expect(statSync(file).mode).toBe(originalMode);
	expect((await save("edit.ts", "stale")).status).toBe(409);
	writeFileSync(file, "first\r\n");
	expect((await save("edit.ts", "a".repeat(262145))).status).toBe(413);
	expect((await save("edit.ts", "bad\0input")).status).toBe(400);
	symlinkSync("edit.ts", join(workspaceDir, "link"));
	expect((await save("link")).status).toBe(400);
	writeFileSync(join(workspaceDir, "binary"), Buffer.from([0xff]));
	expect((await api<WorkspaceFilePreview>(`${url}binary`)).data.version).toBeUndefined();
	expect(readFileSync(file, "utf8")).toBe("first\r\n");
});
