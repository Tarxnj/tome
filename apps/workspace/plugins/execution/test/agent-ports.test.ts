import { fauxAssistantMessage } from "@tome/ai";
import type { Agent, MachineList } from "@tome/shared";
import { afterEach, expect, it, vi } from "vitest";
import { expectPresent } from "../../../../../test/expect-present.ts";
import * as forwarding from "../server/agent-ports.js";
import { portForwards } from "../server/port-forwards.js";
import { checkMembers } from "../server/machine-work.js";
import { scriptCall, startServer, waitFor } from "../../../test/host/fixtures/test-server.js";

afterEach(() => {
	vi.unstubAllEnvs();
});

it("scopes private SSH forwards to one owner chat and closes them on access changes", async () => {
	vi.stubEnv("TOME_MACHINES", "studio,office");
	const tool = forwarding.remotePortTool;
	let readOnly = false;
	using _guard = vi.spyOn(forwarding, "remotePortTool").mockImplementation((host) =>
		tool({
			...host,
			async resolveToolContext(api) {
				const current = await host.resolveToolContext(api);
				return readOnly ? { ...current, ctx: { ...current.ctx, readOnly } } : current;
			},
		}),
	);
	const { server, api, faux } = await startServer();
	const { db, runtime } = server;
	const { data: project } = await api<Agent>("/api/projects", {
		method: "POST",
		body: JSON.stringify({ name: "Studio", base: "agent-tome", machine: "studio" }),
	});
	const grant = { remote_command: true, remote_port: true };
	await db.changeTools("agent-tome", grant);
	await db.changeTools(project.id, grant);
	const newChat = () => runtime.createChannel({ agentId: project.id, approvalMode: "auto_approve" });
	const chat = await newChat();
	const other = await newChat();
	const assigned = expectPresent(await db.getAgent(project.id, chat.id));
	const available = (agent: Agent, owner = true, readOnly = false) =>
		runtime.availableTools(agent, readOnly, owner, undefined, chat.id);
	expect(await available(assigned)).toContain("remote_port");
	expect(await available({ ...assigned, enabledTools: ["remote_port"] })).not.toContain("remote_port");
	expect(await available({ ...assigned, projectMachine: "" })).not.toContain("remote_port");
	expect(await available(assigned, false)).not.toContain("remote_port");
	expect(await available(assigned, true, true)).not.toContain("remote_port");

	const forwards = async () => (await api<MachineList>("/api/machines")).data.forwards;
	let next = 0;
	const call = async (id: string, args: Record<string, string | number>, before?: () => Promise<void>) => {
		const key = `forward-${++next}`;
		faux.setResponses([fauxAssistantMessage([scriptCall("remote_port", args, key)]), fauxAssistantMessage("Done")]);
		await runtime.sendMessage(id, { content: "Manage this project preview." });
		const approval = await waitFor(
			async () =>
				(await db.approvals.list({ channelId: id, status: "pending" }))[0] ??
				(!(await runtime.isChannelRunning(id)) ? null : undefined),
		);
		if (approval) {
			expect(approval.reason).toContain("studio");
			await before?.();
			await runtime.decideApproval(approval.id, "allow_once");
		} else expect(args.action).toBe("list");
		await waitFor(async () => !(await runtime.isChannelRunning(id)) || undefined);
		const messages = expectPresent(await runtime.getChannelDetail(id)).messages;
		return expectPresent(messages.flatMap((m) => m.toolCalls ?? []).find((c) => c.id === key)).result;
	};
	const open = { action: "open", port: 5173, name: "Demo" };
	const close = { action: "close", port: 5173 };
	const list = { action: "list" };
	readOnly = true;
	expect(await call(chat.id, list)).toContain("private SSH project chat");
	readOnly = false;
	await checkMembers(db, "studio", undefined, { device: "phone" });
	const ports = expectPresent(portForwards(db));
	const openPort = ports.open.bind(ports);
	const request = forwarding.agentPorts(db);
	const interrupt = async () => {
		const cancel = new AbortController();
		using _race = vi.spyOn(ports, "open").mockImplementationOnce(async (...params) => {
			const result = await openPort(...params);
			cancel.abort(new Error("Turn cancelled"));
			return result;
		});
		await expect(
			request(
				{
					channel: chat.id,
					conversation: chat.runtimeConversationId,
					machine: "studio",
					input: { ...open, action: "open" },
				},
				cancel.signal,
			),
		).rejects.toThrow("Turn cancelled");
	};
	await interrupt();
	expect(await forwards()).toEqual([]);
	expect(
		await call(chat.id, open, async () => {
			expect(await forwards()).toHaveLength(0);
		}),
	).toContain("5173");
	const first = expectPresent((await forwards())[0]);
	expect(first).toMatchObject({ machine: "studio", remote: 5173, name: "Demo" });
	await interrupt();
	expect(await forwards()).toEqual([first]);
	expect(await call(chat.id, list)).toContain(String(first.port));
	expect(await call(chat.id, open)).toContain(String(first.port));
	expect(await call(other.id, list)).not.toContain("5173");
	expect(await call(other.id, close)).not.toContain("Closed");
	expect(await call(other.id, open)).not.toContain(String(first.port));
	expect(await forwards()).toEqual([first]);
	expect(await call(chat.id, close)).toContain("Closed");
	expect(await forwards()).toEqual([]);
	await call(chat.id, open);
	expect(await forwards()).toHaveLength(1);
	const change = (enabled: boolean) =>
		api(`/api/agents/${project.id}/tools`, { method: "PATCH", body: JSON.stringify({ remote_port: enabled }) });
	expect((await change(false)).status).toBe(200);
	await waitFor(async () => !(await forwards()).length || undefined);
	expect((await change(true)).status).toBe(200);
	await call(chat.id, open);
	expect(await forwards()).toHaveLength(1);
	const manual = await api<{ port: number }>("/api/machines", {
		method: "POST",
		body: JSON.stringify({ machine: "studio", port: 6006 }),
	});
	expect(manual.status).toBe(201);
	await runtime.deleteChannel(other.id);
	expect(await forwards()).toHaveLength(2);
	expect(await call(chat.id, list)).not.toContain("6006");
	await call(chat.id, { ...open, port: 5050 }, async () => {
		expect(
			(
				await api("/api/machines/work", {
					method: "PUT",
					body: JSON.stringify({ machine: "studio", revision: 0, agents: [] }),
				})
			).status,
		).toBe(200);
	});
	expect(await forwards()).toMatchObject([{ machine: "studio", remote: 6006, port: manual.data.port }]);
}, 60_000);
