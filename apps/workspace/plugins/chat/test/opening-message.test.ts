import { afterEach, it, expect, vi } from "vitest";
import { fauxAssistantMessage } from "@tome/ai";
import { startServer } from "../../../test/host/fixtures/test-server.js";

afterEach(() => {
	vi.restoreAllMocks();
});

it("checks profile, project, folder and machine choices before creating a workspace", async () => {
	const { api, server } = await startServer();
	const post = (path: string, body: unknown) => api(path, { method: "POST", body: JSON.stringify(body) });
	const base = "agent-tome";
	const project = (body: object) => post("/api/projects", { base, name: "Draft", ...body });
	expect((await project({ profileId: "missing" })).status).toBe(400);
	expect((await project({ machine: "never-connected" })).status).toBe(403);
	expect((await project({ directory: server.db.dataDir })).status).toBe(400);
	expect((await post("/api/channels", { agentId: base, projectId: base })).status).toBe(400);
	expect((await post("/api/channels", { projectId: base })).status).toBe(400);
	expect((await post("/api/channels", { profileId: "missing" })).status).toBe(400);
	expect(await server.runtime.listChannels({})).toEqual([]);
});

it("preserves a started conversation if a retry fails", async () => {
	const {
		api,
		server: { runtime, db },
		faux,
	} = await startServer();
	const start = () =>
		api<{ channel: { id: string } }>("/api/channels", {
			method: "POST",
			body: JSON.stringify({ message: "Hello", requestId: "opening" }),
		});
	faux.setResponses([fauxAssistantMessage("Hello there")]);
	const first = await start();
	const { id } = first.data.channel;
	await expect.poll(() => runtime.isChannelRunning(id)).toBe(false);
	vi.spyOn(runtime, "sendMessage").mockRejectedValueOnce(new Error("Retry failed"));
	expect((await start()).status).toBe(500);
	expect(await db.getChannel(id)).toBeDefined();
	expect((await start()).data.channel.id).toBe(id);
});

it("reports an unsuccessful cleanup without losing the original message error", async () => {
	const {
		api,
		server: { runtime },
	} = await startServer();
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	vi.spyOn(runtime, "sendMessage").mockRejectedValueOnce(new Error("Delivery failed"));
	vi.spyOn(runtime, "deleteChannel").mockRejectedValueOnce(new Error("Storage busy"));
	expect((await api("/api/channels", { method: "POST", body: JSON.stringify({ message: "Hello" }) })).status).toBe(
		500,
	);
	expect(warning).toHaveBeenCalledWith("Could not remove a failed conversation.");
});

it("keeps a title edited while a send waits for the model and searches the saved title", async () => {
	const { api, server, faux } = await startServer();
	const { runtime, auth } = server;
	const chat = await runtime.createChannel({ agentId: "agent-tome" });
	const summary = "École à Montréal";
	const resolve = auth.resolveModelRef.bind(auth);
	vi.spyOn(auth, "resolveModelRef").mockImplementationOnce(async (...args) => {
		const renamed = await api(`/api/channels/${chat.id}`, {
			method: "PATCH",
			body: JSON.stringify({ summary }),
		});
		expect(renamed).toMatchObject({ status: 200, data: { summary } });
		return resolve(...args);
	});
	faux.setResponses([fauxAssistantMessage("Recorded")]);
	const opening = "Write the report.";
	const sent = await runtime.sendMessage(chat.id, { content: opening });
	expect.soft(sent.channel).toMatchObject({ summary, opening });
	await expect.poll(() => runtime.isChannelRunning(chat.id)).toBe(false);
	expect((await api("/api/channels?q=ecole")).data).toMatchObject([{ id: chat.id, summary, opening }]);
});

it("trims titles, chat previews and branch previews at complete characters", async () => {
	const { server, faux } = await startServer();
	const { runtime, db } = server;
	const chat = await runtime.createChannel({ agentId: "agent-tome" });
	const title = "a".repeat(68);
	const preview = `${title}🧭${"b".repeat(209)}`;
	const answer = "c".repeat(278);
	const gate = Promise.withResolvers<void>();
	faux.setResponses([
		async () => {
			await gate.promise;
			return fauxAssistantMessage(`${answer}👩‍💻 after`);
		},
	]);
	try {
		const sent = await runtime.sendMessage(chat.id, { content: `${preview}🧭 after` });
		expect.soft(sent.channel).toMatchObject({ summary: `${title}…`, opening: `${title}…`, lastMessage: preview });
	} finally {
		gate.resolve();
	}
	await expect.poll(async () => (await db.getChannel(chat.id))?.lastMessageRole).toBe("assistant");
	expect.soft((await db.getChannel(chat.id))?.lastMessage).toBe(answer);
	await expect.poll(() => runtime.isChannelRunning(chat.id)).toBe(false);
	expect((await runtime.forkChannel(chat.id)).lastMessage).toBe(answer);
});
