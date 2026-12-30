import * as fs from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import type { WorkspaceFilePreview, WorkspaceFileEntry } from "@tome/shared";
import { afterEach, it, expect, vi } from "vitest";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { startServer, waitFor } from "../../../test/host/fixtures/test-server.js";

vi.mock("node:fs", async (importOriginal) => ({ ...(await importOriginal<typeof fs>()) }));
afterEach(() => {
	vi.restoreAllMocks();
});

const root = "/api/computers/agent-tome";
const url = `${root}/file?path=review.md`;
async function openDraft() {
	const fixture = await startServer();
	const { server, api } = fixture;
	const { workspaceDir } = expectPresent(await server.db.getAgent("agent-tome"));
	const file = join(workspaceDir, "review.md");
	fs.writeFileSync(file, "First version");
	const {
		data: { version },
	} = await api<WorkspaceFilePreview>(url);
	expect(version).toBeTruthy();
	return {
		...fixture,
		workspaceDir,
		file,
		save: () => api(url, { method: "PATCH", body: JSON.stringify({ content: "Revised", version }) }),
	};
}

it.each(["replaced", "removed"])("preserves the external change if the file is %s while saving", async (change) => {
	const { workspaceDir, file, save } = await openDraft();
	const sync = fs.fsyncSync;
	const before = fs.readdirSync(workspaceDir);
	vi.spyOn(fs, "fsyncSync").mockImplementationOnce((fd) => {
		sync(fd);
		fs.renameSync(file, `${file}.saved`);
		if (change === "replaced") fs.writeFileSync(file, "External version");
	});
	expect((await save()).status).toBe(409);
	expect(fs.readFileSync(`${file}.saved`, "utf8")).toBe("First version");
	if (change === "replaced") expect(fs.readFileSync(file, "utf8")).toBe("External version");
	else expect(fs.existsSync(file)).toBe(false);
	expect(fs.readdirSync(workspaceDir).filter((item) => !before.includes(item))).toEqual(["review.md.saved"]);
});

it("previews complete UTF-8 characters at the byte limit without stripping the byte order mark", async () => {
	const { api, file } = await openDraft();
	const prefix = "a".repeat(256 * 1024 - 2);
	fs.writeFileSync(file, `${prefix}🙂`);
	const clipped = (await api<WorkspaceFilePreview>(url)).data;
	expect(clipped.truncated).toBe(true);
	expect(clipped.content?.length).toBe(prefix.length);
	expect(clipped.content).toBe(prefix);
	expect(clipped.version).toBeUndefined();

	const exact = `\ufeff${prefix.slice(3)}é`;
	fs.writeFileSync(file, exact);
	const complete = (await api<WorkspaceFilePreview>(url)).data;
	expect(complete.content).toBe(exact);
	expect(complete.version).toBeTruthy();
});

it("withholds binary content even when the first invalid byte is at the end", async () => {
	const { api, file } = await openDraft();
	const prefix = Buffer.alloc(256 * 1024 - 2, 97);
	for (const tail of [Buffer.from([0, 1]), Buffer.from([0xf0, 0x9f])]) {
		fs.writeFileSync(file, Buffer.concat([prefix, tail]));
		const binary = (await api<WorkspaceFilePreview>(url)).data;
		expect(binary).toMatchObject({ isBinary: true, content: null, truncated: false });
		expect(binary.version).toBeUndefined();
	}
});

it("blocks editing with an open approval and hides files reserved by the host", async () => {
	const { server, faux, file, api, save } = await openDraft();
	await server.db.updateSettings({ askFirst: true });
	const chat = await server.runtime.createChannel({ agentId: "agent-tome", approvalMode: "ask_always" });
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("write", { path: "review.md", content: "Waiting" }, { id: "hold" })]),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Please change the text." });
	await waitFor(async () =>
		(await server.db.approvals.list({ status: "pending" })).find((a) => a.toolCallId === "hold"),
	);
	expect((await save()).status).toBe(409);
	await server.runtime.stopChannel(chat.id);
	expect(fs.readFileSync(file, "utf8")).toBe("First version");
	const hidden = vi.spyOn(server.db, "sensitiveInternalPaths").mockReturnValue([file]);
	const view = await api<{ entries: WorkspaceFileEntry[] }>(`${root}/files`);
	expect(view.status).toBe(200);
	expect(view.data.entries.some((entry) => entry.name === "review.md")).toBe(false);
	hidden.mockRestore();
	vi.spyOn(fs, "openSync").mockImplementationOnce(() => {
		throw new Error("Cannot read this file.");
	});
	expect((await api(url)).status).toBe(400);
	expect((await api(`${root}/status`, { method: "POST" })).status).toBe(404);
});

it("pages the visible files in a folder after directories and skips reserved entries", async () => {
	const { server, api } = await startServer();
	const { workspaceDir } = expectPresent(await server.db.getAgent("agent-tome"));
	const dir = join(workspaceDir, "large");
	fs.mkdirSync(join(dir, "z"), { recursive: true });
	fs.mkdirSync(join(dir, ".git"));
	const hidden = join(dir, "private");
	vi.spyOn(server.db, "sensitiveInternalPaths").mockReturnValue([hidden]);
	fs.writeFileSync(hidden, "");
	const names = Array.from({ length: 299 }, (_, i) => `item-${100 + i}.txt`);
	for (const name of names) fs.writeFileSync(join(dir, name), "");
	const path = `${root}/files?path=large`;
	const list = (query = "") => api<{ entries: WorkspaceFileEntry[]; pages?: number }>(path + query);
	const full = await list();
	expect(full.status).toBe(200);
	expect(full.data.entries.map((entry) => entry.name)).toEqual(["z", ...names]);
	expect(full.data.pages).toBeUndefined();
	fs.writeFileSync(join(dir, "item-399.txt"), "Last");
	const first = await list();
	expect(first.data.entries).toEqual(full.data.entries);
	expect(first.data.pages).toBe(2);
	const second = await list("&page=2");
	expect(second.data.entries.map((entry) => entry.path)).toEqual(["large/item-399.txt"]);
	fs.unlinkSync(join(dir, "item-399.txt"));
	expect((await list("&page=2")).data).toMatchObject({ page: 1, pages: 1, entries: full.data.entries });
	for (const page of ["0", "-1", "1.5", "many"]) expect((await list(`&page=${page}`)).status).toBe(400);
});

it("lists, edits and resets only the checkout assigned to this conversation", async () => {
	const { server, api } = await startServer();
	const { db, computer } = server;
	const { workspaceDir, id } = await db.createProject({ name: "Draft", projectMachine: "" });
	const folder = join(db.workspacesDir, "tree-review");
	fs.mkdirSync(folder);
	fs.writeFileSync(join(folder, ".git"), "gitdir: review");
	const chat = await server.runtime.createChannel({ agentId: id });
	await db.sqlite.run("INSERT INTO tome_app_checkouts VALUES(?,?,?)", chat.id, folder, "review");
	fs.writeFileSync(join(workspaceDir, "note"), "Parent");
	fs.writeFileSync(join(folder, "note"), "Checkout");
	fs.writeFileSync(join(folder, "review.txt"), "Only here");
	const endpoint = (part: string) => `/api/computers/${id}/${part}?channelId=${chat.id}`;
	const files = await api<{ entries: WorkspaceFileEntry[] }>(endpoint("files"));
	expect(files.status, JSON.stringify(files.data)).toBe(200);
	expect.soft(files.data.entries.map((file) => file.name)).toEqual(["note", "review.txt"]);
	const path = `${endpoint("file")}&path=note`;
	const { data } = await api<WorkspaceFilePreview>(path);
	expect.soft(data.content).toBe("Checkout");
	const edit = await api(path, { method: "PATCH", body: JSON.stringify({ version: data.version, content: "Saved" }) });
	expect(edit.status).toBe(200);
	expect.soft(fs.readFileSync(join(folder, "note"), "utf8")).toBe("Saved");
	expect.soft(fs.readFileSync(join(workspaceDir, "note"), "utf8")).toBe("Parent");

	const main = computer.ensureTerminal(id, workspaceDir);
	const child = computer.ensureTerminal(id, folder);
	const named = computer.ensureTerminal(id, folder, 100, 28, JSON.stringify([chat.id, "build"]));
	expect.soft(child === main).toBe(false);
	expect((await api(endpoint("terminal/reset"), { method: "POST" })).status).toBe(200);
	const fresh = computer.ensureTerminal(id, folder);
	expect.soft(fresh === child).toBe(false);
	expect.soft(computer.ensureTerminal(id, workspaceDir) === main).toBe(true);
	await computer.closeTerminal(folder);
	for (const session of [named, fresh])
		expect.soft(session.child.exitCode !== null || session.child.signalCode !== null).toBe(true);
	expect(computer.ensureTerminal(id, workspaceDir) === main).toBe(true);
});
