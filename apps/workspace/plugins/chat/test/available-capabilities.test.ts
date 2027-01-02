import { describe, expect, it } from "vitest";
import { useChatHost } from "../../../test/support/chat-host.js";
import { parseAnswer } from "../web/answers/panel.js";

describe("available capabilities", () => {
	const { start, currentCapabilities } = useChatHost();
	it("shows the agent a renderable chart without leading every answer toward an input", async () => {
		const host = await start();
		const chat = await host.live.runtime.createChannel({ agentId: "agent-tome" });
		const { prompt } = await currentCapabilities(host, chat.id);
		const example = prompt.match(/```tome-ui\n([\s\S]*?)\n```/)?.[1];
		const panel = parseAnswer(example ?? "");
		expect(panel?.children.some((item) => item.kind === "plot")).toBe(true);
		expect(panel?.controls.size).toBe(0);
	});
	it("describes the context boundary only while delegation is available", async () => {
		const host = await start();
		const agentId = "agent-tome";
		await host.live.db.updateAgent(agentId, { enabledTools: ["spawn_subagent"] });
		const chat = await host.live.runtime.createChannel({ agentId });
		const { prompt } = await currentCapabilities(host, chat.id);
		expect(prompt).toContain("fresh by default");
		expect(prompt).toContain("before this turn");
		await host.live.db.updateAgent(agentId, { enabledTools: ["read"] });
		expect((await currentCapabilities(host, chat.id)).prompt).not.toContain("spawn_subagent");
	});
	it("withdraws private history and app setup while a guest can see the conversation", async () => {
		const host = await start({
			phone: { origin: "https://owner.example.test", port: 0, sharing: true },
			disabledExtensions: ["codemode"],
		});
		const agentId = "agent-tome";
		const tools = ["app_access", "read", "search_history"];
		await host.live.db.updateAgent(agentId, { enabledTools: tools });
		const chat = await host.live.runtime.createChannel({ agentId });
		const access = `/api/channels/${chat.id}/sharing`;
		expect((await currentCapabilities(host, chat.id)).tools).toEqual(tools);
		const invite = await host.call(access, {
			method: "POST",
			body: JSON.stringify({ name: "Visitor", role: "viewer" }),
		});
		expect(invite.ok).toBe(true);
		const shared = await currentCapabilities(host, chat.id);
		expect(shared.tools).toEqual(["read"]);
		expect(shared.prompt).not.toMatch(/app_access|search_history/);
		const member = new URL((await invite.json()).url).pathname.split("/").at(-1);
		const event = await currentCapabilities(host, chat.id, () =>
			host.live.runtime.submitEvent(chat.id, "A new issue arrived.", "issue-1"),
		);
		expect(event.tools).toEqual(["read"]);
		expect((await host.call(`${access}/members/${member}`, { method: "DELETE" })).ok).toBe(true);
		expect((await currentCapabilities(host, chat.id)).tools).toEqual(tools);
	});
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
		expect(first.prompt).toContain("Settings → Devices → Connect Tailscale");
		expect(first.prompt).toContain("same Tailscale network");
		expect(first.prompt).toContain("Open navigation → Settings → Devices → Check connection");
		expect(first.prompt).toContain("Get pairing code");
		expect(first.prompt).toContain("Share → Invite people");
		expect(first.prompt).toContain("joined guest");
		expect(first.prompt).toContain("Workspace defaults → Local diagnostics");
		expect(first.prompt).not.toContain("Automatic backups");
		expect(first.prompt).toContain("Workspace defaults → Background activity on");
		expect(first.prompt).toContain("Permissions → Ask before acting off");
		expect(first.prompt).toContain("Chat settings");
		expect(first.prompt).not.toMatch(
			/Hidden profile|Private project notes|Automations|\/schedule|Data & Backup|save_tool/,
		);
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
	});
	it("keeps owner controls out of remote requests and delegated work", async () => {
		const host = await start({ backgroundHost: "desktop" });
		const agentId = "agent-tome";
		await host.live.db.updateSettings({ userName: "Casey" });
		await host.live.db.updateAgent(agentId, { enabledTools: ["read"] });
		for (const startedBy of ["user", "a2a", "subagent"] as const) {
			const chat = await host.live.runtime.createChannel({ agentId, startedBy });
			const { prompt } = await currentCapabilities(host, chat.id);
			expect(prompt.includes("Casey")).toBe(startedBy === "user");
			expect(prompt.includes("remote agent request")).toBe(startedBy === "a2a");
			expect(prompt.includes("delegated assignment")).toBe(startedBy === "subagent");
			expect(prompt).not.toContain("Alt+Enter");
			expect(prompt.includes("Steer now")).toBe(startedBy === "user");
			expect(prompt.includes("Keyboard shortcuts")).toBe(startedBy === "user");
			expect(prompt.includes("Automations")).toBe(startedBy === "user");
			expect(prompt.includes("Background activity off")).toBe(startedBy === "user");
			expect(prompt.includes("Activity → Work in progress")).toBe(startedBy === "user");
			expect(prompt.includes("Data & Backup → Automatic backups")).toBe(startedBy === "user");
			expect(prompt.includes("Local diagnostics")).toBe(startedBy === "user");
			expect(prompt.includes("/schedule")).toBe(startedBy === "user");
			expect(prompt.includes("/permissions")).toBe(startedBy === "user");
			for (const token of ["```tome-ui", "<table label=", "<number id=", "Add to draft"]) {
				expect(prompt.includes(token)).toBe(startedBy === "user");
			}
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
		expect(sharing.prompt).toContain("file card");
		expect(sharing.prompt).toContain("Run this copy");
		expect(sharing.prompt).toContain("public URLs");
		expect(sharing.prompt).toContain("local tests");
		expect(sharing.prompt).toContain("inside the workspace");
		expect(sharing.prompt).toContain("preview_app");
		await host.live.db.updateAgent(agentId, { enabledTools: ["write"] });
		const local = await currentCapabilities(host, chat.id);
		expect(local.prompt).toContain("scripts off by default");
		expect(local.prompt).toContain("Run on an HTML draft");
		expect(local.prompt).toContain("Start preview");
		expect(local.prompt).not.toMatch(/public URLs|local tests|Read before editing/);
		expect(local.prompt).not.toContain("send_file");
		expect(local.prompt).not.toContain("preview_app");
		expect(local.prompt).not.toContain("shell command");
	});
	it.each([
		{ disabled: "notes", hasPages: true },
		{ disabled: "preview", hasPages: false },
		{ disabled: "computer", hasPages: false },
	])("matches live draft guidance to installed views without $disabled", async ({ disabled, hasPages }) => {
		const host = await start({ disabledApps: [disabled] });
		const agentId = "agent-tome";
		await host.live.db.updateAgent(agentId, { enabledTools: ["write", "bash"] });
		const chat = await host.live.runtime.createChannel({ agentId });
		const { prompt } = await currentCapabilities(host, chat.id);
		expect(prompt.includes("live preview")).toBe(hasPages);
		expect(prompt.includes("preview access")).toBe(hasPages);
		expect(prompt.includes("Run on an HTML draft")).toBe(hasPages);
		expect(prompt).not.toContain(".xlsx");
		expect(prompt).not.toContain("send_file");
	});
	it("intersects profile and project permissions for manuals, documents and specialists", async () => {
		const host = await start({ disabledExtensions: ["codemode"] });
		const { db, runtime } = host.live;
		const profile = await db.createProfile({ name: "Reader" });
		await db.updateAgent(profile.id, { enabledTools: ["read_document", "lookup_docs", "list_models", "classify"] });
		const project = await db.createProject({
			name: "Studio",
			projectMachine: "",
			enabledTools: ["read_document", "edit_document", "list_models", "generate_image", "classify"],
		});
		const chat = await runtime.createChannel({ agentId: project.id, profileId: profile.id });
		const first = await currentCapabilities(host, chat.id);
		expect(first.tools).toEqual(["classify", "list_models", "read_document"]);
		expect(first.prompt).not.toMatch(/lookup_docs|generate_image|edit_document/);
		await db.updateAgent(project.id, { enabledTools: ["lookup_docs"] });
		const after = await currentCapabilities(host, chat.id);
		expect(after.tools).toEqual(["lookup_docs"]);
		expect(after.prompt).not.toMatch(/read_document|list_models|specialist model/);
	});
	it.each(["notes", "attachments", "providers"])(
		"withdraws the affected tools when the %s app is disabled",
		async (disabled) => {
			const host = await start({ disabledApps: [disabled], disabledExtensions: ["codemode"] });
			const chat = await host.live.runtime.createChannel({ agentId: "agent-tome" });
			const { tools, prompt } = await currentCapabilities(host, chat.id);
			const hidden =
				disabled === "notes"
					? ["read_document", "create_document", "edit_document"]
					: ["list_models", "generate_image", "classify"];
			for (const name of hidden) {
				expect(tools).not.toContain(name);
				expect(prompt).not.toContain(name);
			}
		},
	);
	it("limits collaborative documents to their own user conversation", async () => {
		const host = await start({ disabledExtensions: ["codemode"] });
		for (const startedBy of ["user", "subagent", "a2a"] as const) {
			const chat = await host.live.runtime.createChannel({ agentId: "agent-tome", startedBy });
			const { tools, prompt } = await currentCapabilities(host, chat.id);
			expect(tools.includes("read_document")).toBe(startedBy === "user");
			expect(prompt.includes("read_document")).toBe(startedBy === "user");
		}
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
