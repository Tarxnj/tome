import { expectPresent } from "../../../../../test/expect-present.ts";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { describe, expect, it, vi } from "vitest";
import { useChatHost } from "../../../test/support/chat-host.js";

describe("file search and model input", () => {
	const { start } = useChatHost();
	it("finds a report by glob, searches it and shares it as a download in chat", async () => {
		const { live, faux } = await start();
		const agent = await live.db.updateAgent("agent-tome", {
			toolPolicy: "auto_approve",
			enabledTools: ["ls", "find", "grep", "send_file"],
		});
		const chat = await live.runtime.createChannel({ agentId: "agent-tome" });
		const reports = join(expectPresent(agent).workspaceDir, "reports");
		mkdirSync(join(reports, "dist"), { recursive: true });
		writeFileSync(join(reports, "dist", "compiled.txt"), "Quarterly");
		writeFileSync(join(reports, "budget.CSV"), "Quarterly,10\nQuarterly,12");
		writeFileSync(join(reports, "report.txt"), "Notes");
		faux.setResponses([
			fauxAssistantMessage([
				fauxToolCall("ls", { path: "reports" }, { id: "files" }),
				fauxToolCall("find", { query: "*.csv" }, { id: "budget" }),
				fauxToolCall("find", { query: "report.txt" }, { id: "notes" }),
				fauxToolCall("find", { query: "reports/*.t?t" }, { id: "path-glob" }),
				fauxToolCall("grep", { pattern: "quarterly", path: "reports", maxResults: 1 }, { id: "match" }),
			]),
			fauxAssistantMessage([
				fauxToolCall("send_file", { path: "reports/budget.CSV", label: "Budget.csv" }, { id: "share" }),
			]),
			fauxAssistantMessage("Ready."),
		]);
		await live.runtime.sendMessage(chat.id, { content: "Find and share the budget report." });
		const results = await vi.waitFor(
			async () => {
				const messages = (await live.runtime.getChannelDetail(chat.id))?.messages ?? [];
				expect(messages.some((msg) => msg.content === "Ready.")).toBe(true);
				return new Map(messages.flatMap((msg) => msg.toolCalls ?? []).map((call) => [call.id, call.result]));
			},
			{ timeout: 8000 },
		);
		expect(results.get("files")).toContain("dist/");
		expect(results.get("notes")).toContain("reports/report.txt");
		expect(results.get("match")).toContain("budget.CSV:1: Quarterly,10");
		expect(results.get("match")).not.toContain("Quarterly,12");
		expect(results.get("share")).toContain("Budget.csv");
		expect(results.get("budget")).toContain("reports/budget.CSV");
		expect(results.get("path-glob")).toContain("reports/report.txt");
		expect(results.get("path-glob")).not.toContain("compiled.txt");
	});

	it("sends uploaded documents and images to the model in a single message", async () => {
		const { live, faux, call } = await start();
		const chat = await live.runtime.createChannel({ agentId: "agent-tome" });
		const post = (path: string, body: unknown) =>
			call(path, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(body),
			});
		const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jBZYAAAAASUVORK5CYII=";
		const attachments = [
			{ filename: "brief.txt", mimeType: "text/plain", dataBase64: Buffer.from("Ship Friday").toString("base64") },
			{
				filename: "note.xml",
				mimeType: "application/xml",
				dataBase64: Buffer.from("<note>Friday</note>").toString("base64"),
			},
			{
				filename: "budget.xlsx",
				mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
				dataBase64: Buffer.from("504b030414000000", "hex").toString("base64"),
			},
			{ filename: "diagram.png", mimeType: "image/png", dataBase64: png },
			{ filename: "thumb.avif", mimeType: "image/avif", dataBase64: "YWJj" },
			{ filename: "thumb.bmp", mimeType: "image/bmp", dataBase64: "YWJj" },
		];
		const ids: string[] = [];
		for (const file of attachments) {
			const response = await post("/api/attachments", { ...file, channelId: chat.id });
			expect(response.status).toBe(201);
			const attachment = await response.json();
			ids.push(attachment.id);
			if (file.mimeType.startsWith("image/")) {
				expect(attachment.modality).toBe("image");
				const download = await call(`/api/attachments/${attachment.id}`);
				expect(download.headers.get("content-type")).toBe(file.mimeType);
				expect(download.headers.get("content-disposition")).toMatch(/^inline/);
				expect(Buffer.from(await download.arrayBuffer()).toString("base64")).toBe(file.dataBase64);
			}
		}
		let observed: unknown;
		faux.setResponses([
			(context) => {
				observed = context.messages.findLast((message) => message.role === "user")?.content;
				return fauxAssistantMessage("Received.");
			},
		]);
		const sent = await post(`/api/channels/${chat.id}/messages`, { content: "Review", attachmentIds: ids });
		expect(sent.status).toBe(200);
		await expect
			.poll(() => observed)
			.toEqual([
				{
					type: "text",
					text: `Review\n\n[Attached file: brief.txt]\nShip Friday\n\n[Attached file: note.xml]\n<note>Friday</note>\n\n[Attached binary file: budget.xlsx (application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, 8 bytes)]\n\n[Image 1: ${ids[3]}]\n\n[Attached binary file: thumb.avif (image/avif, 3 bytes)]\n\n[Attached binary file: thumb.bmp (image/bmp, 3 bytes)]`,
				},
				{ type: "image", mimeType: "image/png", data: png },
			]);
	});
});
