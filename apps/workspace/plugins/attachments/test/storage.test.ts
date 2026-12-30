import * as fs from "node:fs/promises";
import { link, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, it, vi, expect } from "vitest";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { startServer, waitFor } from "../../../test/host/fixtures/test-server.js";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { messageWithAttachments } from "../server/message-content.js";

vi.mock("node:fs/promises", async (original) => ({ ...(await original<typeof fs>()) }));
afterEach(() => {
	vi.restoreAllMocks();
});

it("does not keep a file for invalid input or a failed metadata transaction", async () => {
	const {
		server: { db },
		api,
	} = await startServer();
	const upload = (dataBase64: string) =>
		api("/api/attachments", {
			method: "POST",
			body: JSON.stringify({ filename: "draft", mimeType: "text/plain", dataBase64 }),
		});
	const initial = await readdir(db.attachmentsDir);
	expect((await upload(Buffer.alloc(20 * 1024 * 1024 + 1).toString("base64"))).status).toBe(413);
	expect.soft((await upload("^^^")).status).toBe(400);
	vi.spyOn(db, "createAttachment").mockRejectedValueOnce(new Error("disk unavailable"));
	expect((await upload("aGk=")).status).toBe(500);
	expect(await readdir(db.attachmentsDir)).toEqual(initial);
});

it("never publishes a multiply-linked file or leaves an artifact after a database error", async () => {
	const {
		server: { db, runtime },
		faux,
	} = await startServer();
	const agent = await db.createProject({ name: "Files", projectMachine: "", enabledTools: ["send_file"] });
	const chat = await runtime.createChannel({ agentId: agent.id, approvalMode: "auto_approve" });
	const path = (name: string) => join(agent.workspaceDir, name);
	await writeFile(path("one.txt"), "One");
	await link(path("one.txt"), path("alias.txt"));
	await writeFile(path("two.txt"), "Two");
	const initial = await readdir(db.attachmentsDir);
	const save = vi.spyOn(db, "createAttachment").mockRejectedValueOnce(new Error("disk unavailable"));
	const calls = ["alias.txt", "two.txt"].map((name) => fauxToolCall("send_file", { path: name }, { id: name }));
	faux.setResponses([fauxAssistantMessage(calls, { stopReason: "toolUse" }), fauxAssistantMessage("Done")]);
	const { submissionId } = await runtime.sendMessage(chat.id, { content: "Share my files." });
	const settlement = await waitFor(async () => (await runtime.store.getSubmission(submissionId))?.settlement);
	expect(settlement.status).toBe("done");
	await expect.poll(() => runtime.isChannelRunning(chat.id)).toBe(false);
	const results = expectPresent(await runtime.getChannelDetail(chat.id)).messages.flatMap(
		(message) => message.toolCalls ?? [],
	);
	expect.soft(results.map((r) => r.isError)).toEqual([true, true]);
	expect.soft(save.mock.calls.map(([data]) => data.filename)).toEqual(["two.txt"]);
	expect(await readdir(db.attachmentsDir)).toEqual(initial);
});

it("keeps the original upload name and extension when a working copy needs a shorter UTF-8 name", async () => {
	const {
		server: { db },
		api,
	} = await startServer();
	const { workspaceDir } = expectPresent(await db.getAgent("agent-tome"));
	const filename = `${"春".repeat(100)}.xlsx`;
	const bytes = Buffer.concat([Buffer.from("PK\x03\x04"), Buffer.alloc(18)]);
	const upload = await api<{ id: string }>("/api/attachments", {
		method: "POST",
		body: JSON.stringify({ filename, mimeType: "application/zip", dataBase64: bytes.toString("base64") }),
	});
	expect(upload.status).toBe(201);
	const file = expectPresent(await db.getAttachment(upload.data.id));
	const message = await messageWithAttachments("Read", "", [file], workspaceDir);
	expect(message).toContain(filename);
	const folder = expectPresent((await readdir(workspaceDir)).find((name) => name.startsWith("document-")));
	const copy = join(folder, `${"春".repeat(83)}.xlsx`);
	expect(message).toContain(JSON.stringify(copy));
	expect(await fs.readFile(join(workspaceDir, copy))).toEqual(bytes);
});

it("removes the temporary working folder after a document copy fails", async () => {
	const {
		server: { db },
	} = await startServer();
	const { workspaceDir } = expectPresent(await db.getAgent("agent-tome"));
	const diskPath = join(db.attachmentsDir, "document");
	await writeFile(diskPath, Buffer.concat([Buffer.from("PK\x03\x04"), Buffer.alloc(18)]));
	const file = await db.createAttachment({
		diskPath,
		filename: "report.docx",
		sizeBytes: 22,
		channelId: null,
		modality: "document",
		mimeType: "application/zip",
	});
	const initial = await readdir(workspaceDir);
	const write = vi.spyOn(fs, "writeFile").mockRejectedValueOnce(new Error("Disk full"));
	await expect(messageWithAttachments("Read", "", [file], workspaceDir)).rejects.toMatchObject({ status: 400 });
	expect(write).toHaveBeenCalledOnce();
	expect(await readdir(workspaceDir)).toEqual(initial);
});

it("retains the original storage failure when clearing the partial upload also fails", async () => {
	const {
		server: { db },
		api,
	} = await startServer();
	const remove = fs.rm;
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	vi.spyOn(fs, "rm").mockImplementationOnce(async (...args) => {
		await remove(...args);
		throw Error("Failed to confirm deletion");
	});
	vi.spyOn(db, "createAttachment").mockRejectedValueOnce(Error("Storage fault"));
	const response = await api("/api/attachments", {
		method: "POST",
		body: JSON.stringify({ filename: "notes.txt", mimeType: "text/plain", dataBase64: "aGk=" }),
	});
	expect(response.status).toBe(500);
	expect(warning).toHaveBeenCalledWith("Could not remove an incomplete attachment.");
});

it("rejects invalid text and reports a missing upload consistently for preview and download", async () => {
	const {
		server: { db },
		api,
	} = await startServer();
	const diskPath = join(db.attachmentsDir, "invalid-utf8");
	await writeFile(diskPath, new Uint8Array([0xff, 0xfe, 0xfa]));
	const bad = await db.createAttachment({
		filename: "report.txt",
		diskPath,
		channelId: null,
		modality: "document",
		mimeType: "text/plain",
		sizeBytes: 3,
	});
	expect.soft((await api(`${bad.url}/preview`)).status).toBe(422);
	expect.soft(await messageWithAttachments("Read", "", [bad], undefined)).toContain("Attached binary file");
	await fs.unlink(diskPath);
	expect.soft((await api(`${bad.url}/preview`)).status).toBe(404);
	expect((await api(bad.url)).status).toBe(404);
});

it("removes all newly prepared copies if a later attachment is missing", async () => {
	const {
		server: { db },
	} = await startServer();
	const { workspaceDir } = expectPresent(await db.getAgent("agent-tome"));
	const diskPath = join(db.attachmentsDir, "document");
	await writeFile(diskPath, Buffer.concat([Buffer.from("PK\x03\x04"), Buffer.alloc(18)]));
	const file = await db.createAttachment({
		filename: "plan.docx",
		diskPath,
		channelId: null,
		modality: "document",
		mimeType: "application/zip",
		sizeBytes: 22,
	});
	const before = await readdir(workspaceDir);
	await expect(
		messageWithAttachments("Read", "", [file, { ...file, diskPath: "" }], workspaceDir),
	).rejects.toMatchObject({ status: 400 });
	expect(await readdir(workspaceDir)).toEqual(before);
});

it("declines a stored upload replaced by a link for previews, downloads and model input", async () => {
	const {
		server: { db, url, token },
		api,
	} = await startServer();
	const diskPath = join(db.attachmentsDir, "summary");
	const original = join(db.attachmentsDir, "other");
	await writeFile(original, "other");
	await link(original, diskPath);
	const file = await db.createAttachment({
		filename: "summary.txt",
		diskPath,
		channelId: null,
		modality: "document",
		mimeType: "text/plain",
		sizeBytes: 5,
	});
	expect.soft((await api(`${file.url}/preview`)).status).toBe(404);
	const response = await fetch(url + file.url, { headers: { "x-tome-token": token } });
	expect.soft(response.status).toBe(404);
	await response.body?.cancel();
	await expect(messageWithAttachments("Read", "", [file], undefined)).rejects.toMatchObject({ status: 400 });
});
