import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall, getCurrentTools } from "@tome/ai";
import { expect, it, vi } from "vitest";
import { useChatHost } from "../support/chat-host.js";

const { start, stop } = useChatHost();

it.each(["read-only", "profile", "project", "allowed"] as const)(
	"checks the outcome of a write requested under %s access",
	async (mode) => {
		const { live, faux } = await start();
		const { db, runtime } = live;
		const profile = await db.createProfile({ name: "Editor" });
		const project = await db.createProject({ name: "Paper", projectMachine: "", toolPolicy: "auto_approve" });
		const path = join(project.workspaceDir, "draft.txt");
		await writeFile(path, "original");
		if (mode === "profile" || mode === "project")
			await db.changeTools(mode === "profile" ? profile.id : project.id, { write: false });
		const chat = await runtime.createChannel({
			profileId: profile.id,
			agentId: project.id,
			readOnly: mode === "read-only",
			approvalMode: "auto_approve",
		});
		const offered: string[] = [];
		let result: boolean | undefined;
		faux.setResponses([
			(ctx) => {
				offered.push(...getCurrentTools(ctx.messages).map((t) => t.name));
				return fauxAssistantMessage(
					[fauxToolCall("write", { path: "draft.txt", content: "revised" }, { id: "attempt" })],
					{ stopReason: "toolUse" },
				);
			},
			(ctx) => {
				const response = ctx.messages.find((m) => m.role === "toolResult" && m.toolCallId === "attempt");
				if (response?.role === "toolResult") result = response.isError;
				return fauxAssistantMessage("Finished.");
			},
		]);
		await runtime.sendMessage(chat.id, { content: "Revise the draft if permitted." });
		await vi.waitFor(
			async () => {
				expect(await runtime.isChannelRunning(chat.id)).toBe(false);
				expect(offered).toContain("read");
			},
			{ timeout: 6000 },
		);
		expect(offered.includes("write")).toBe(mode === "allowed");
		expect(result).toBe(mode !== "allowed");
		await stop();
		const { live: restarted } = await start();
		expect((await restarted.db.getChannel(chat.id))?.profileId).toBe(profile.id);
		expect(await readFile(path, "utf8")).toBe(mode === "allowed" ? "revised" : "original");
	},
	15000,
);
