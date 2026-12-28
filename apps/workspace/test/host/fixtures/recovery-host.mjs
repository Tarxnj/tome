import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { appendFile, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { defineExtension, defineTool } from "@tome/agent";
import { Type } from "@tome/ai";
import { createTomeServer } from "../../../src/http/http-server.ts";

const [dataDir, mode, replay, baseUrl, point] = process.argv.slice(2);
const nested = point.startsWith("nested-");
const requireApproval = point === "approval" || nested;
const tool = defineTool({
	name: "recovery_probe",
	description: "Check a local marker.",
	parameters: Type.Object({}),
	replay,
	async execute(_args, api) {
		await appendFile(path.join(dataDir, "executions"), "called\n");
		if (mode === "start" && point === "inside") {
			api.output("Working before interruption\n");
			await new Promise(() => {});
		}
		return { output: [{ type: "text", text: "Probe completed." }] };
	},
});
const host = await createTomeServer({
	dataDir,
	port: 0,
	webDistDir: null,
	extensions: [defineExtension({ name: "recovery-test", tools: [tool] })],
});
const filename = path.join(dataDir, "channel");
if (mode === "start") {
	await host.auth.saveCustomEndpoint({
		id: "local-fixture",
		name: "Fixture",
		baseUrl,
		defaultModel: "model",
		models: ["model"],
	});
	await host.db.updateSettings({ defaultProvider: "local-fixture", defaultModel: "model", onboardingCompleted: true });
	await host.db.updateAgent("agent-tome", {
		enabledTools: nested ? ["recovery_probe", "codemode"] : ["recovery_probe"],
	});
	const ch = await host.runtime.createChannel({ agentId: "agent-tome" });
	await host.db.updateChannel(ch.id, { approvalMode: requireApproval ? "ask_always" : "auto_approve" });
	await writeFile(filename, ch.id);
	let handoffSaved = point !== "nested-handoff";
	if (!handoffSaved) {
		const store = host.runtime.store;
		const put = store.putMemo.bind(store);
		store.putMemo = async (...args) => {
			const saved = await put(...args);
			if (saved?.kind === "park_wait") {
				// Stop between saving the tool's wait and journaling the activity result.
				handoffSaved = true;
				await new Promise(() => {});
			}
			return saved;
		};
	}
	await host.runtime.sendMessage(ch.id, { content: "Run the probe." });
	const deadline = Date.now() + 12000;
	while (Date.now() < deadline) {
		const detail = await host.runtime.getChannelDetail(ch.id);
		const pending = detail.pendingApprovals[0];
		if (nested && pending?.toolName === "codemode") {
			await host.runtime.decideApproval(pending.id, "allow_once");
			continue;
		}
		const settled = detail.messages.some((m) =>
			m.toolCalls?.some((t) => t.name === "recovery_probe" && t.status === "done"),
		);
		const progress = await host.runtime.store.listProgress(ch.runtimeConversationId);
		const flushed = progress.some(
			(row) => row.payload.kind === "tool" && row.payload.output.includes("Working before interruption"),
		);
		if (
			(requireApproval && handoffSaved && pending?.toolName === "recovery_probe") ||
			(point === "committed" && settled) ||
			(point === "inside" && flushed)
		) {
			process.send({ point, approvalId: pending?.id });
			break;
		}
		await delay(15);
	}
	if (Date.now() >= deadline) throw new Error(`Did not reach crash point ${point}`);
} else {
	const id = await readFile(filename, "utf8");
	if (requireApproval) {
		const pending = (await host.db.approvals.list({ channelId: id, status: "pending" }))[0];
		if (!pending) throw new Error("Missing pending approval on restart");
		const response = await fetch(`${host.url}/api/diagnostics/tasks`, { headers: { "x-tome-token": host.token } });
		const { tasks } = await response.json();
		if (!tasks.some((task) => task.channelId === id && task.waits.some((wait) => wait.kind === "approval")))
			throw new Error("The restored task is missing its approval wait.");
		const reply = once(process, "message");
		process.send({ approvalId: pending.id });
		if ((await reply)[0] !== "approve") throw new Error("Missing decision");
		await host.runtime.decideApproval(pending.id, "allow_once");
	}
	const end = Date.now() + 15000;
	let detail;
	while (Date.now() < end) {
		detail = await host.runtime.getChannelDetail(id);
		if (detail?.pendingApprovals.length || detail?.messages.some((message) => message.content === "Recovered."))
			break;
		await new Promise((resolve) => setTimeout(resolve, 25));
	}
	const sync = await host.db.sqlite.get("PRAGMA synchronous");
	process.send({
		messages: detail?.messages.map((m) => ({ content: m.content, calls: m.toolCalls })),
		pendingApprovals: detail?.pendingApprovals.map((approval) => approval.toolName),
		sync,
	});
	await host.close();
}
