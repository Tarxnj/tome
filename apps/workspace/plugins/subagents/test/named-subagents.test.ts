import { expectPresent } from "../../../../../test/expect-present.ts";
import { fauxAssistantMessage, fauxToolCall, getCurrentTools } from "@tome/ai";
import { assert, expect, it } from "vitest";

import { scriptCall, startServer, waitFor } from "../../../test/host/fixtures/test-server.js";
it("forks only completed parent turns, validates nested results and lets siblings await each other", async () => {
	const { server, faux } = await startServer();
	await server.db.updateSettings({ askFirst: false });
	const chat = await server.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
	const send = async (content: string, answer: string) => {
		await server.runtime.sendMessage(chat.id, { content });
		await expect
			.poll(
				async () => {
					const detail = await server.runtime.getChannelDetail(chat.id);
					return detail?.messages.at(-1)?.content;
				},
				{ timeout: 20_000, message: `Waiting for ${content}` },
			)
			.toBe(answer);
	};
	const call = (id: string, name: string, args: Parameters<typeof fauxToolCall>[1]) =>
		fauxAssistantMessage([
			name === "message_subagent" && !["get", "denied"].includes(id)
				? scriptCall(name, args, id)
				: fauxToolCall(name, args, { id }),
		]);
	const resultSchema = {
		type: "object",
		properties: { items: { type: "array", items: { type: "integer" } } },
		required: ["items"],
		additionalProperties: false,
	};
	const replies: string[] = [];
	faux.setResponses([
		fauxAssistantMessage("prior answer 7331"),
		call("forker", "spawn_subagent", {
			role: "Writer",
			name: "writer",
			task: "Outline",
			context: "fork",
			tools: ["read"],
			resultSchema,
		}),
		(ctx) => {
			replies.push(JSON.stringify(ctx.messages));
			return fauxAssistantMessage('{"items":[3,4]}');
		},
		fauxAssistantMessage("writer done"),
		call("boot", "spawn_subagent", {
			role: "Editor",
			task: "Ask writer",
			name: "editor",
			tools: ["message_subagent"],
		}),
		call("denied", "message_subagent", { action: "stop", name: "writer" }),
		(ctx) => {
			replies.push(JSON.stringify(ctx.messages.filter((m) => m.role === "toolResult" && m.toolCallId === "denied")));
			return call("get", "message_subagent", {
				action: "send",
				name: "writer",
				message: "score?",
				wait: true,
				resultSchema,
			});
		},
		fauxAssistantMessage('{"items":[7]}'),
		(ctx) => {
			replies.push(JSON.stringify(ctx.messages.filter((m) => m.role === "toolResult")));
			return fauxAssistantMessage("heard answer");
		},
		fauxAssistantMessage("editor done"),
		call("carry", "message_subagent", { action: "configure", name: "writer", carryFile: "report.txt" }),
		call("schema", "message_subagent", { action: "list", resultSchema }),
		call("lookup", "message_subagent", { action: "answer", name: "writer" }),
		call("halt", "message_subagent", { action: "stop", name: "writer" }),
		call("archive", "message_subagent", { action: "archive", name: "writer" }),
		call("closed", "message_subagent", { action: "send", name: "writer", message: "ignored" }),
		call("restore", "message_subagent", { action: "restore", name: "writer" }),
		call("move", "message_subagent", { action: "configure", name: "writer", machine: "not-enabled" }),
		fauxAssistantMessage("restored"),
		call("wrong", "message_subagent", { action: "send", name: "writer", message: "again", resultSchema }),
		fauxAssistantMessage('{"items":[false]}'),
		fauxAssistantMessage("rejected"),
	]);
	await send("recall this", "prior answer 7331");
	await send("private current request", "writer done");
	expect(replies[0]).toContain("prior answer 7331");
	expect(replies[0]).not.toContain("private current request");
	expect(replies[0]).not.toContain("forker");
	await send("Send editor", "editor done");
	expect(replies[1]).toContain("Only the parent");
	expect(replies[2]).toContain("[7]");
	await send("Collect and archive", "restored");
	await send("Invalid reply", "rejected");
	const calls = expectPresent(await server.runtime.getChannelDetail(chat.id)).messages.flatMap(
		(m) => m.toolCalls ?? [],
	);
	expect(calls.find((c) => c.id === "carry")?.result).toContain("only when changing the machine");
	expect(calls.find((c) => c.id === "schema")?.result).toContain("Only messages");
	expect(calls.find((c) => c.id === "halt")?.result).toContain("Stopped");
	expect(calls.find((c) => c.id === "lookup")?.result).toContain("[7]");
	expect(calls.find((c) => c.id === "closed")?.isError).toBe(true);
	expect(calls.find((c) => c.id === "move")?.isError).toBe(true);
	expect(calls.find((c) => c.id === "restore")?.isError).toBeFalsy();
	expect(calls.find((c) => c.id === "wrong")).toMatchObject({ isError: true });
	expect(calls.find((c) => c.id === "forker")?.result).toContain("[3,4]");
}, 60000);
it("keeps a named helper across turns, validates its answer and narrows tool access", async () => {
	const { server, faux } = await startServer();
	const agentId = "agent-tome";
	await server.db.updateSettings({ askFirst: false });
	const chat = await server.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const menus: string[][] = [];
	const received: string[] = [];
	const turn = async (content: string, answer: string) => {
		await server.runtime.sendMessage(chat.id, { content });
		await waitFor(async () =>
			(await server.runtime.getChannelDetail(chat.id))?.messages.find((m) => m.content === answer),
		);
	};
	faux.setResponses([
		fauxAssistantMessage([
			fauxToolCall(
				"spawn_subagent",
				{
					role: "Editor",
					name: "editor",
					task: "Count paragraphs",
					tools: ["read", "ls"],
					context: "recent",
					resultFields: { count: "number" },
				},
				{ id: "one" },
			),
		]),
		(ctx) => {
			menus.push(getCurrentTools(ctx.messages).map((t) => t.name));
			received.push(JSON.stringify(ctx.messages));
			return fauxAssistantMessage('{"count":3,"extra":"skip"}');
		},
		(ctx) => {
			received.push(JSON.stringify(ctx.messages.find((m) => m.role === "toolResult" && m.toolCallId === "one")));
			return fauxAssistantMessage("Counted.");
		},
		fauxAssistantMessage([
			scriptCall(
				"message_subagent",
				{ name: "editor", action: "configure", modelId: "missing-model" },
				"invalid-model",
			),
		]),
		fauxAssistantMessage([
			scriptCall(
				"message_subagent",
				{ name: "editor", action: "configure", modelId: "faux-1", tools: ["read"] },
				"two",
			),
		]),
		fauxAssistantMessage([
			scriptCall("message_subagent", { name: "editor", action: "send", message: "Count again" }, "three"),
		]),
		(ctx) => {
			menus.push(getCurrentTools(ctx.messages).map((t) => t.name));
			received.push(JSON.stringify(ctx.messages));
			return fauxAssistantMessage("Rechecked the draft.");
		},
		(ctx) => {
			received.push(JSON.stringify(ctx.messages.find((m) => m.role === "toolResult" && m.toolCallId === "three")));
			return fauxAssistantMessage("Finished.");
		},
	]);
	await turn("Check chapter nine", "Counted.");
	expect(received[0]).toContain("Check chapter nine");
	expect(received[1]).toContain("count");
	expect(received[1]).not.toContain("extra");
	await turn("Ask the editor once more.", "Finished.");
	const calls = (await server.runtime.getChannelDetail(chat.id))?.messages.flatMap((m) => m.toolCalls ?? []);
	expect(calls?.find((c) => c.id === "invalid-model")?.result).toContain("Unknown helper model");
	expect(calls?.find((c) => c.id === "two")?.isError).toBeFalsy();
	expect(menus.map((m) => m.sort())).toEqual([["ls", "read"], ["read"]]);
	expect(received[2]).toContain("Count paragraphs");
	expect(received[3]).toContain("Rechecked the draft.");
	await expect.poll(async () => (await server.db.listSubagents(chat.id))[0]?.summary).toBe("Rechecked the draft.");
	expect(await server.db.listSubagents(chat.id)).toHaveLength(1);
});

it("can correct a malformed structured answer once without repeating the assignment", async () => {
	const { server, faux } = await startServer();
	await server.db.updateSettings({ askFirst: false });
	const chat = await server.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
	const history: string[] = [];
	faux.setResponses([
		fauxAssistantMessage([
			fauxToolCall(
				"spawn_subagent",
				{ role: "counter", task: "Count the files", repair: true, resultFields: { count: "number" } },
				{ id: "count" },
			),
		]),
		fauxAssistantMessage('{"count":"4"}'),
		(ctx) => {
			history.push(JSON.stringify(ctx.messages));
			return fauxAssistantMessage('{"count":4}');
		},
		(ctx) => {
			history.push(JSON.stringify(ctx.messages));
			return fauxAssistantMessage("Final answer.");
		},
	]);
	await server.runtime.sendMessage(chat.id, { content: "How many files?" });
	await waitFor(async () => !(await server.runtime.isChannelRunning(chat.id)) || undefined);
	expect(history[0]).toContain("Correct the JSON");
	expect(history[1]).toContain("count");
	expect((await server.db.listSubagents(chat.id)).map((row) => row.summary)).toEqual(['{"count":4}']);
});

it("returns an error after one unsuccessful JSON repair", async () => {
	const { server, faux } = await startServer();
	await server.db.updateSettings({ askFirst: false });
	const chat = await server.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
	faux.setResponses([
		fauxAssistantMessage([
			fauxToolCall(
				"spawn_subagent",
				{ role: "counter", task: "Count", repair: true, resultFields: { count: "number" } },
				{ id: "bad-count" },
			),
		]),
		fauxAssistantMessage("bad"),
		fauxAssistantMessage('{"count":false}'),
		fauxAssistantMessage("Could not format the count."),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Count once." });
	await waitFor(async () => !(await server.runtime.isChannelRunning(chat.id)) || undefined);
	const call = (await server.runtime.getChannelDetail(chat.id))?.messages
		.flatMap((m) => m.toolCalls ?? [])
		.find((c) => c.id === "bad-count");
	expect(call?.isError).toBe(true);
	expect(call?.result).toContain("Invalid answer field");
});

it("refuses an unavailable explicit model before creating a helper", async () => {
	const { server, faux } = await startServer();
	const chat = await server.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
	faux.setResponses([
		fauxAssistantMessage([
			fauxToolCall(
				"spawn_subagent",
				{ role: "Reader", task: "Read the note", modelId: "missing-model" },
				{ id: "bad-model" },
			),
		]),
		fauxAssistantMessage("No helper"),
		fauxAssistantMessage("Done"),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Check model availability" });
	await waitFor(async () => !(await server.runtime.isChannelRunning(chat.id)) || undefined);
	expect(await server.db.listSubagents(chat.id)).toHaveLength(0);
	const calls = (await server.runtime.getChannelDetail(chat.id))?.messages.flatMap((m) => m.toolCalls ?? []);
	expect(calls?.find((c) => c.id === "bad-model")).toMatchObject({
		isError: true,
		result: expect.stringContaining("Unknown helper model"),
	});
});

it("restricts helper results to the parent thread and refuses to widen the original assignment", async () => {
	const { server, faux } = await startServer();
	await server.db.updateSettings({ askFirst: false });
	const open = () => server.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
	const parent = await open();
	const other = await open();
	const turn = async (id: string) => {
		await server.runtime.sendMessage(id, { content: "Check the assignment" });
		await waitFor(async () => !(await server.runtime.isChannelRunning(id)) || undefined);
		return (await server.runtime.getChannelDetail(id))?.messages.flatMap((m) => m.toolCalls ?? []) ?? [];
	};
	const assignment = { name: "reader", role: "Reader", task: "Read the note", tools: ["read"] };
	const call = (id: string, name: string, args: Parameters<typeof fauxToolCall>[1]) =>
		fauxAssistantMessage([name === "spawn_subagent" ? fauxToolCall(name, args, { id }) : scriptCall(name, args, id)]);
	faux.setResponses([
		call("read-note", "spawn_subagent", assignment),
		fauxAssistantMessage("Private result 439"),
		fauxAssistantMessage("Finished reading."),
	]);
	await turn(parent.id);
	const [child] = await server.db.listSubagents(parent.id);
	assert(child);
	expect(child.status).toBe("completed");
	const status = { subagentId: child.id, wait: false };
	faux.setResponses([
		call("status", "check_subagent", status),
		call("duplicate", "spawn_subagent", assignment),
		call("invalid-tool", "spawn_subagent", { ...assignment, name: "other", tools: ["unregistered-tool"] }),
		call("widen", "message_subagent", { action: "configure", name: "reader", tools: ["write"] }),
		call("unavailable", "spawn_subagent", { ...assignment, name: "travel", machine: "missing-machine" }),
		fauxAssistantMessage("Checked."),
		call("foreign", "check_subagent", status),
		fauxAssistantMessage("No access."),
	]);
	const calls = await turn(parent.id);
	expect(calls.find((c) => c.id === "status")?.result).toContain("Private result 439");
	for (const [id, reason] of [
		["duplicate", "already taken"],
		["invalid-tool", "unavailable"],
		["widen", "only be narrowed"],
		["unavailable", "Machine is not available"],
	] as const) {
		expect(calls.find((c) => c.id === id)?.result).toContain(reason);
	}
	const foreign = (await turn(other.id)).find((c) => c.id === "foreign");
	expect(foreign?.result).toContain("not found");
	expect(foreign?.result).not.toContain("Private result 439");
	expect(await server.db.listSubagents(parent.id)).toHaveLength(1);
});

it.each([
	{ allowed: ["read"], hint: "This read-only assignment allows read." },
	{ allowed: [], hint: "No tools are available for this read-only assignment." },
])("reports the effective read-only choices and retries without widening them ($hint)", async ({ allowed, hint }) => {
	const { server, faux } = await startServer();
	const agentId = "agent-tome";
	await server.db.updateAgent(agentId, { enabledTools: ["spawn_subagent", "write", ...allowed] });
	const chat = await server.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const assign = (id: string, tools: string[]) =>
		fauxAssistantMessage([
			fauxToolCall("spawn_subagent", { role: "Reader", task: "Review the note", readOnly: true, tools }, { id }),
		]);
	const menus: string[][] = [];
	faux.setResponses([
		assign("blocked", ["write"]),
		assign("retry", allowed),
		(ctx) => {
			menus.push(getCurrentTools(ctx.messages).map((tool) => tool.name));
			return fauxAssistantMessage("Review complete.");
		},
		fauxAssistantMessage("Finished."),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Check the note without changing it." });
	await waitFor(async () => !(await server.runtime.isChannelRunning(chat.id)) || undefined);
	const transcript = await server.runtime.getChannelDetail(chat.id);
	const blocked = transcript?.messages
		.flatMap((message) => message.toolCalls ?? [])
		.find((call) => call.id === "blocked");
	expect(blocked?.result).toContain(hint);
	expect(menus).toEqual([allowed]);
	expect(await server.db.listSubagents(chat.id)).toHaveLength(1);
});

it("drops deleted helpers from the team and frees their names for a new assignment", async () => {
	const { server, faux } = await startServer();
	await server.db.updateSettings({ askFirst: false });
	const chat = await server.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
	const assign = (id: string) =>
		fauxAssistantMessage([
			fauxToolCall(
				"spawn_subagent",
				{
					name: "editor",
					role: "Editor",
					task: "Read the draft",
					tools: ["read"],
				},
				{ id },
			),
		]);
	const send = async (content: string) => {
		await server.runtime.sendMessage(chat.id, { content });
		await waitFor(async () => !(await server.runtime.isChannelRunning(chat.id)) || undefined);
	};
	faux.setResponses([assign("first"), fauxAssistantMessage("First answer."), fauxAssistantMessage("Done.")]);
	await send("Read this.");
	const [first] = await server.db.listSubagents(chat.id);
	assert(first);
	expect(await server.runtime.deleteChannel(first.childChannelId)).toBe(true);
	faux.setResponses([
		fauxAssistantMessage([scriptCall("message_subagent", { action: "list" }, "team")]),
		assign("second"),
		fauxAssistantMessage("Second answer."),
		fauxAssistantMessage("Done again."),
	]);
	await send("List the team and read it again.");
	const calls = (await server.runtime.getChannelDetail(chat.id))?.messages.flatMap((m) => m.toolCalls ?? []) ?? [];
	expect(calls.find((c) => c.id === "team")?.result).not.toContain(first.id);
	expect(calls.find((c) => c.id === "second")?.isError).toBeFalsy();
	const remaining = await server.db.listSubagents(chat.id);
	expect(remaining).toHaveLength(1);
	expect(remaining[0]?.id).not.toBe(first.id);
});
