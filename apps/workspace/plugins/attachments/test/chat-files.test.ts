import { mkdtemp, rm, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { expect, it } from "vitest";
import { createTomeServer } from "../../../src/http/http-server.js";
import { messageWithAttachments } from "../server/message-content.js";

it("rejects an unreadable image without disclosing the file name", async () => {
	const file = {
		id: "img",
		filename: "missing.png",
		mimeType: "image/png",
		sizeBytes: 1,
		modality: "image" as const,
		diskPath: "",
		url: "/api/attachments/img",
		channelId: null,
		createdAt: "2026-01-01T00:00:00Z",
	};
	await expect(messageWithAttachments("Describe it", "", [file], undefined)).rejects.toMatchObject({
		status: 400,
		message: "An attachment is unavailable. Please reattach the file.",
	});
});

it("keeps whole characters at the text attachment limit", async () => {
	const root = await realpath(await mkdtemp(join(tmpdir(), "tome-text-")));
	try {
		const diskPath = join(root, "notes.txt");
		const file = {
			id: "notes",
			filename: "notes.txt",
			mimeType: "text/plain",
			modality: "document" as const,
			diskPath,
			url: "/api/attachments/notes",
			channelId: null,
			createdAt: new Date().toISOString(),
		};
		for (const count of [11_998, 11_999]) {
			const prefix = "x".repeat(count);
			const body = `${prefix}📚more`;
			await writeFile(diskPath, body);
			const message = await messageWithAttachments(
				"",
				"",
				[{ ...file, sizeBytes: Buffer.byteLength(body) }],
				undefined,
			);
			expect(message).toBe(`[Attached file: notes.txt, truncated]\n${prefix}${count === 11_998 ? "📚" : ""}`);
		}
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

it("lists files in chats, keeps draft uploads private and downloads Unicode names", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-files-"));
	const host = await createTomeServer({ dataDir, port: 0, webDistDir: null });
	try {
		const model = fauxProvider({ provider: "files", models: [{ id: "model", name: "Files" }] });
		host.auth.models.setProvider(model.provider);
		await host.db.updateSettings({ defaultProvider: "files", defaultModel: "model" });
		model.setResponses([fauxAssistantMessage("Got it")]);
		const chat = await host.runtime.createChannel({ agentId: "agent-tome" });
		const headers = { "x-tome-token": host.token, "content-type": "application/json" };
		const base = `${host.url}/api/attachments`;
		const upload = async (filename: string) =>
			(
				await fetch(base, {
					method: "POST",
					headers,
					body: JSON.stringify({
						filename,
						mimeType: "text/plain",
						dataBase64: Buffer.from("summary").toString("base64"),
					}),
				})
			).json();
		const name = "Équipe 50%_预算.txt";
		const att = await upload(name);
		await upload("draft.txt");
		const office = await upload("budget.xlsx");
		expect((await fetch(`${host.url + office.url}/preview`, { headers })).status).toBe(404);
		expect(await (await fetch(host.url + office.url, { headers })).text()).toBe("summary");
		expect(await (await fetch(`${host.url + att.url}/preview`, { headers })).json()).toEqual({ text: "summary" });
		const response = await fetch(host.url + att.url, { headers });
		expect(response.status).toBe(200);
		expect(response.headers.get("cache-control")).toBe("no-store");
		expect(response.headers.get("content-disposition")).toContain(`filename*=UTF-8''${encodeURIComponent(name)}`);
		expect(await response.text()).toBe("summary");
		expect((await fetch(base)).status).toBe(401);
		const files = async (q = "") => (await fetch(`${base}?q=${encodeURIComponent(q)}`, { headers })).json();
		expect(await files()).toEqual([]);
		await host.runtime.sendMessage(chat.id, { content: "Summarize this", attachmentIds: [att.id] });
		const list = await files("50%_");
		expect(list).toHaveLength(1);
		expect(list[0]).toMatchObject({ filename: name, channelId: chat.id });
		expect(list[0]).not.toHaveProperty("diskPath");
		expect(list[0].origin).toBe("upload");
		expect(await (await fetch(`${base}?origin=artifact`, { headers })).json()).toEqual([]);
		expect(await (await fetch(`${base}?origin=upload`, { headers })).json()).toHaveLength(1);
		expect(await files("50X_")).toEqual([]);
		expect(await files()).toHaveLength(1);
		await host.db.updateChannel(chat.id, { summary: "", opening: "Project budget" });
		expect(await files("budget")).toMatchObject([{ chatTitle: "Project budget", filename: name }]);
		await host.runtime.deleteChannel(chat.id);
		expect(await files()).toEqual([]);
	} finally {
		await host.close();
		await rm(dataDir, { recursive: true, force: true });
	}
});

it.each(["report.docx", "budget.xlsx"])(
	"passes a working copy of %s to local tools without editing the upload",
	async (filename) => {
		const root = await realpath(await mkdtemp(join(tmpdir(), "tome-copy-")));
		try {
			const diskPath = join(root, "upload");
			const original = Buffer.from(`PK\x03\x04${"file contents".repeat(3)}`);
			await writeFile(diskPath, original);
			const file = {
				id: "upload",
				filename,
				diskPath,
				mimeType: "application/octet-stream",
				sizeBytes: original.length,
				modality: "document" as const,
				url: "/api/attachments/upload",
				channelId: null,
				createdAt: new Date().toISOString(),
			};
			const readOnly = await messageWithAttachments("Read", "", [file], undefined);
			expect(readOnly).toContain("Attached binary file");
			const message = await messageWithAttachments("Edit", "", [file], root);
			const copy = /Working copy: ("[^"]+")/.exec(String(message))?.[1];
			if (!copy) throw new Error("Missing working copy");
			const path = join(root, JSON.parse(copy));
			expect(await readFile(path)).toEqual(original);
			await writeFile(path, "edited");
			expect(await readFile(diskPath)).toEqual(original);
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	},
);
