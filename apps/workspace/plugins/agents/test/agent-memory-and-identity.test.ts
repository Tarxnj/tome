import { describe, expect, it } from "vitest";
import { useChatHost } from "../../../test/support/chat-host.js";

describe("agent memory and identity", () => {
	const { start, stop, currentCapabilities } = useChatHost();
	it("recalls saved preferences only outside projects, protects concurrent edits and forgets on clear", async () => {
		const host = await start({ phone: { origin: "https://owner.example.test", port: 0, sharing: true } });
		const { db, runtime } = host.live;
		const agentId = "agent-tome";
		const project = await db.createProject({ name: "Report", projectMachine: "" });
		await db.sqlite.run("UPDATE tome_app_agents SET project_machine=NULL WHERE id=?", project.id);
		expect((await db.getAgent(project.id))?.projectMachine).toBe("");
		const url = `/api/agents/${agentId}/memory`;
		const update = (text: string, revision: string | null) =>
			host.call(url, { method: "PUT", body: JSON.stringify({ text, revision }) });
		expect(await (await host.call(url)).json()).toEqual({ text: "", revision: null });
		expect((await host.call(`/api/agents/${project.id}/memory`)).status).toBe(404);
		expect((await update("x".repeat(2049), null)).status).toBe(400);
		const first = await (await update("Prefer millimetres.", null)).json();
		expect((await update("Stale edit", null)).status).toBe(409);
		const second = await (await update("Prefer kilometres.", first.revision)).json();
		expect((await update("", first.revision)).status).toBe(409);
		expect(JSON.stringify(await (await host.call("/api/bootstrap")).json())).not.toContain("kilometres");
		for (const id of [agentId, project.id]) {
			const chat = await runtime.createChannel({ agentId: id });
			const { prompt } = await currentCapabilities(host, chat.id);
			expect(prompt.includes("Prefer kilometres.")).toBe(id === agentId);
			expect(prompt.includes("/memory")).toBe(id !== project.id);
			expect(prompt).not.toContain("Prefer millimetres.");
		}
		const shared = await runtime.createChannel({ agentId });
		await db.updateSettings({ userName: "Private tester" });
		const firstRequest = await currentCapabilities(host, shared.id);
		expect(firstRequest.prompt).toContain("Private tester");
		expect(firstRequest.prompt).toContain("Prefer kilometres.");
		const invitation = await host.call(`/api/channels/${shared.id}/sharing`, {
			method: "POST",
			body: JSON.stringify({ name: "Guest", role: "viewer" }),
		});
		expect(invitation.ok).toBe(true);
		// A failed guest lookup must not restore the previous private prompt.
		await db.sqlite.exec("CREATE TEMP VIEW tome_app_guest_access AS SELECT * FROM missing_guest_table");
		try {
			const failed = await currentCapabilities(host, shared.id);
			expect(failed.prompt).not.toMatch(/kilometres|Private tester|app_access|search_history/);
			expect(failed.tools).not.toContain("app_access");
			expect(failed.tools).not.toContain("search_history");
		} finally {
			await db.sqlite.exec("DROP VIEW temp.tome_app_guest_access");
		}
		const after = await currentCapabilities(host, shared.id);
		expect(after.prompt).toContain("shared conversation");
		expect(after.prompt).not.toMatch(/kilometres|Private tester/);
		await stop();
		const disabled = await start({ disabledApps: ["agents"] });
		expect((await disabled.call(url)).status).toBe(404);
		const privateChat = await disabled.live.runtime.createChannel({ agentId });
		expect((await currentCapabilities(disabled, privateChat.id)).prompt).not.toContain("kilometres");
		await stop();
		const reopened = await start();
		expect(await (await reopened.call(url)).json()).toEqual(second);
		const cleared = await reopened.call(url, {
			method: "PUT",
			body: JSON.stringify({ text: "", revision: second.revision }),
		});
		expect(await cleared.json()).toEqual({ text: "", revision: null });
		const chat = await reopened.live.runtime.createChannel({ agentId });
		expect((await currentCapabilities(reopened, chat.id)).prompt).not.toContain("kilometres");
	});
	it("identifies the workspace assistant separately from project names and the selected model", async () => {
		const host = await start();
		const { db, runtime } = host.live;
		const project = await db.createProject({ name: "October report", title: "Project", projectMachine: "" });
		for (const agentId of ["agent-tome", project.id]) {
			const chat = await runtime.createChannel({ agentId });
			const { prompt } = await currentCapabilities(host, chat.id);
			expect(prompt).toContain("You are tome,");
			expect(prompt).toContain("Selected model: studio");
			if (agentId === project.id) {
				expect(prompt).toContain("Project: October report");
				expect(prompt).not.toContain("You are October report");
			}
		}
	});
	it("uses the renamed default profile in an existing project chat", async () => {
		const host = await start();
		const { db, runtime } = host.live;
		const project = await db.createProject({ name: "Research notes", projectMachine: "" });
		const chat = await runtime.createChannel({ agentId: project.id });
		expect((await currentCapabilities(host, chat.id)).prompt).toContain("You are tome,");
		const changed = await host.call("/api/agents/agent-tome", {
			method: "PATCH",
			body: JSON.stringify({ name: "Scout", roleDescription: "Check claims against source documents." }),
		});
		expect(changed.status).toBe(200);
		const { prompt } = await currentCapabilities(host, chat.id);
		expect(prompt).toContain("You are Scout,");
		expect(prompt).toContain("Check claims against source documents.");
		expect(prompt).toContain("Project: Research notes");
	});
});
