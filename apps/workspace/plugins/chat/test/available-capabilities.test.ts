import { describe, expect, it } from "vitest";
import { useChatHost } from "../../../test/support/chat-host.js";

describe("available capabilities", () => {
	const { start, currentCapabilities } = useChatHost();
	it("explains the current app and approval controls without adding a tool or exposing other agents", async () => {
		const host = await start({ backgroundHost: "service", disabledApps: ["inbox", "backups"] });
		const { db, runtime } = host.live;
		const agentId = "agent-tome";
		await db.updateAgent(agentId, { enabledTools: ["read"] });
		await db.createProject({ name: "Hidden profile", instructions: "Private project notes" });
		const chat = await runtime.createChannel({ agentId });
		const first = await currentCapabilities(host, chat.id);
		expect(first.tools).toEqual(["read"]);
		expect(first.prompt).toContain("/tools");
		expect(first.prompt).toContain("Settings → Plugins");
		expect(first.prompt).toContain("host switches apply to all devices");
		expect(first.prompt).toContain("Connect Tailscale");
		expect(first.prompt).toContain("Check connection");
		expect(first.prompt).toContain("Get pairing code");
		expect(first.prompt).toContain("Share → Invite people");
		expect(first.prompt).toContain("joined guest");
		expect(first.prompt).toContain("Background activity on");
		expect(first.prompt).toContain("Ask before acting off");
		expect(first.prompt).not.toMatch(/Hidden profile|Private project notes|\/schedule|Data & Backup|save_tool/);
		await db.updateSettings({ askFirst: true });
		await db.updateChannel(chat.id, { approvalMode: "auto_approve" });
		const next = await currentCapabilities(host, chat.id);
		expect(next.prompt).toContain("Ask before acting on");
		expect(next.prompt).toContain("/permissions: Auto-approve");
		expect(next.prompt).not.toContain("Ask before acting off");
		expect(next.tools).toEqual(first.tools);
	});
	it.each(["tools", "agents"])("omits the disabled /%s command independently", async (disabled) => {
		const host = await start({ disabledApps: [disabled] });
		const chat = await host.live.runtime.createChannel({ agentId: "agent-tome" });
		const { prompt } = await currentCapabilities(host, chat.id);
		expect(prompt.includes("/tools")).toBe(disabled !== "tools");
		expect(prompt.includes("/agent settings")).toBe(disabled !== "agents");
		expect(prompt.includes("/memory")).toBe(disabled !== "agents");
	});
	it("keeps owner controls out of remote requests and delegated work", async () => {
		const host = await start({ backgroundHost: "desktop" });
		const agentId = "agent-tome";
		await host.live.db.updateAgent(agentId, { enabledTools: ["read"] });
		for (const startedBy of ["user", "a2a", "subagent"] as const) {
			const chat = await host.live.runtime.createChannel({ agentId, startedBy });
			const { prompt } = await currentCapabilities(host, chat.id);
			expect(prompt.includes("Background activity off")).toBe(startedBy === "user");
			expect(prompt.includes("/schedule")).toBe(startedBy === "user");
			expect(prompt.includes("/permissions")).toBe(startedBy === "user");
		}
	});
	it("distinguishes saved drafts, running projects, local tests and the public browser", async () => {
		const host = await start();
		const agentId = "agent-tome";
		await host.live.db.updateAgent(agentId, {
			enabledTools: ["write", "send_file", "computer_navigate", "bash", "preview_app"],
		});
		const chat = await host.live.runtime.createChannel({ agentId });
		const sharing = await currentCapabilities(host, chat.id);
		expect(sharing.prompt).toContain("send_file");
		expect(sharing.prompt).toContain("public URLs");
		expect(sharing.prompt).toContain("local tests");
		expect(sharing.prompt).toContain("preview_app");
		await host.live.db.updateAgent(agentId, { enabledTools: ["write"] });
		const local = await currentCapabilities(host, chat.id);
		expect(local.prompt).toContain("scripts off by default");
		expect(local.prompt).toContain("Run as app");
		expect(local.prompt).toContain("Start development server");
		expect(local.prompt).not.toMatch(/public URLs|local tests|Read before editing/);
		expect(local.prompt).not.toContain("send_file");
		expect(local.prompt).not.toContain("preview_app");
		expect(local.prompt).not.toContain("shell command");
	});
	it.each([
		{ disabled: "voice", hasPages: true },
		{ disabled: "preview", hasPages: false },
		{ disabled: "computer", hasPages: false },
	])("matches live draft guidance to installed views without $disabled", async ({ disabled, hasPages }) => {
		const host = await start({ disabledApps: [disabled] });
		const agentId = "agent-tome";
		await host.live.db.updateAgent(agentId, { enabledTools: ["write", "bash"] });
		const chat = await host.live.runtime.createChannel({ agentId });
		const { prompt } = await currentCapabilities(host, chat.id);
		expect(prompt.includes("live preview")).toBe(hasPages);
		expect(prompt.includes("Run as app")).toBe(hasPages);
		expect(prompt).not.toContain(".xlsx");
		expect(prompt).not.toContain("send_file");
	});
	it("omits claims about actions and drafts in a chat with no tools", async () => {
		const host = await start();
		const agentId = "agent-tome";
		await host.live.db.updateAgent(agentId, { enabledTools: [] });
		const chat = await host.live.runtime.createChannel({ agentId });
		const { prompt } = await currentCapabilities(host, chat.id);
		expect(prompt).toContain("no action tools");
		expect(prompt).not.toMatch(/browses the web|runs commands|named tools|live preview/);
	});
});
