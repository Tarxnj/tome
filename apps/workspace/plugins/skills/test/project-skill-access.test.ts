import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { expect, it } from "vitest";
import { useChatHost } from "../../../test/support/chat-host.js";

const { start, stop, currentCapabilities } = useChatHost();

it("keeps saved skills usable but stops listing and loading project files when file tools are disabled", async () => {
	const host = await start();
	const { db } = host.live;
	const agent = await db.createProfile({ name: "Reviewer", enabledTools: ["read", "load_skill"] });
	const folder = join(agent.workspaceDir, ".agents", "skills", "receipts");
	await mkdir(folder, { recursive: true });
	await writeFile(
		join(folder, "SKILL.md"),
		"---\nname: receipts\ndescription: Check expenses\n---\nCompare receipts.",
	);
	const path = `/api/skills/project/${agent.id}`;
	const [file] = await (await host.call(path)).json();
	const choice = { method: "PUT", body: JSON.stringify({ slug: file.slug, revision: file.revision, enabled: true }) };
	expect((await host.call(path, choice)).status).toBe(200);
	await db.skills.create({
		slug: "writing",
		title: "Review writing",
		instructions: "Read for tone.",
		agentIds: [],
		summary: "Check tone",
		discoverable: true,
	});
	const chat = await host.live.runtime.createChannel({ agentId: agent.id });
	expect((await currentCapabilities(host, chat.id)).prompt).toContain("Check expenses");
	await stop();

	const restricted = await start({ disabledExtensions: ["files"] });
	expect.soft(await (await restricted.call(path)).json()).toEqual([]);
	expect.soft((await restricted.call(path, choice)).status).toBe(403);
	const current = await restricted.live.runtime.createChannel({ agentId: agent.id });
	const { prompt, tools } = await currentCapabilities(restricted, current.id);
	expect(tools).toEqual(["load_skill"]);
	expect(prompt).toContain("Check tone");
	expect.soft(prompt).not.toContain("Check expenses");
	restricted.faux.setResponses([
		fauxAssistantMessage(
			[
				fauxToolCall("load_skill", { slug: "receipts" }, { id: "project" }),
				fauxToolCall("load_skill", { slug: "writing" }, { id: "saved" }),
			],
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage("Finished."),
	]);
	await restricted.live.runtime.sendMessage(current.id, { content: "Load receipts." });
	await expect.poll(() => restricted.live.runtime.isChannelRunning(current.id)).toBe(false);
	const detail = await restricted.live.runtime.getChannelDetail(current.id);
	expect.soft(detail?.messages.flatMap((m) => m.toolCalls ?? [])).toMatchObject([
		{ id: "project", status: "error" },
		{ id: "saved", status: "done" },
	]);
	expect((await restricted.call("/api/skills/writing", { method: "DELETE" })).status).toBe(200);
	const empty = await restricted.live.runtime.createChannel({ agentId: agent.id });
	expect((await currentCapabilities(restricted, empty.id)).tools).toEqual([]);
});
