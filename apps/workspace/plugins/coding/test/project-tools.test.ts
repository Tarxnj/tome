import { expectPresent } from "../../../../../test/expect-present.ts";
import { chmodSync, mkdirSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall, getCurrentSystemPrompt, getCurrentTools } from "@tome/ai";
import { expect, it } from "vitest";
import { openEventsWs, startServer, waitFor } from "../../../test/host/fixtures/test-server.js";

it("overlaps independent reads and executes mixed rounds in order", async () => {
	const { server, faux } = await startServer();
	const agent = expectPresent(await server.db.getAgent("agent-tome"));
	const path = "notes.txt";
	writeFileSync(join(agent.workspaceDir, path), "original");
	const trace: string[] = [];

	const { promise: bothStarted, resolve: release } = Promise.withResolvers<void>();
	server.runtime.reloadExtensions([
		{
			name: "observe-rounds",
			hooks: {
				async beforeTool(call) {
					trace.push(`start ${call.name}`);
					if (trace.length === 2) release();
					await bothStarted;
				},
				afterTool(call, result) {
					trace.push(`end ${call.name}`);
					return result;
				},
			},
		},
	]);
	const chat = await server.runtime.createChannel({ agentId: agent.id, approvalMode: "auto_approve" });
	const read = (id: string) => fauxToolCall("read", { path }, { id });
	faux.setResponses([
		(ctx) => {
			expect(
				getCurrentTools(ctx.messages)
					.map((tool) => tool.name)
					.sort(),
			).toEqual(["bash", "codemode", "edit", "lookup_docs", "read", "search_history", "spawn_subagent", "write"]);
			return fauxAssistantMessage([read("first"), read("second")], { stopReason: "toolUse" });
		},
		fauxAssistantMessage(
			[read("before"), fauxToolCall("write", { path, content: "revised" }, { id: "write" }), read("after")],
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage("Done"),
	]);
	try {
		await server.runtime.sendMessage(chat.id, { content: "Check and revise notes." });
		await waitFor(async () => ((await server.runtime.isChannelRunning(chat.id)) ? undefined : true), 4000);
	} finally {
		release();
	}
	expect(trace).toEqual([
		"start read",
		"start read",
		"end read",
		"end read",
		"start read",
		"end read",
		"start write",
		"end write",
		"start read",
		"end read",
	]);
	const calls = expectPresent(await server.runtime.getChannelDetail(chat.id)).messages.flatMap(
		(m) => m.toolCalls ?? [],
	);
	expect(calls.find((c) => c.id === "before")?.result).toContain("original");
	expect(calls.find((c) => c.id === "after")?.result).toContain("revised");
});

it("keeps project extras callable through Code Mode and restores direct access when it is off", async () => {
	const { server, faux, api } = await startServer();
	const { ws, events } = await openEventsWs(server);
	const project = await server.db.createProject({
		name: "Manual",
		projectMachine: "",
		enabledTools: ["read", "ls", "codemode", "list_agents"],
	});
	writeFileSync(join(project.workspaceDir, "manual.txt"), "field guide");
	const chat = await server.runtime.createChannel({ agentId: project.id, approvalMode: "auto_approve" });
	const menus: string[][] = [];
	let prompt = "";
	faux.setResponses([
		(ctx) => {
			menus.push(
				getCurrentTools(ctx.messages)
					.map((t) => t.name)
					.sort(),
			);
			prompt = getCurrentSystemPrompt(ctx.messages);
			const code = `const [doc, agents] = await Promise.all([tools.read({path:"manual.txt"}),tools.list_agents({})]); return [doc, agents, "write" in tools ? "write enabled" : "read only"]`;
			return fauxAssistantMessage([fauxToolCall("codemode", { code }, { id: "c1" })], { stopReason: "toolUse" });
		},
		fauxAssistantMessage("Done"),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Find my project and read the manual." });
	await waitFor(async () => ((await server.runtime.isChannelRunning(chat.id)) ? undefined : true));
	const calls = expectPresent(await server.runtime.getChannelDetail(chat.id)).messages.flatMap(
		(m) => m.toolCalls ?? [],
	);
	const result = calls.find((c) => c.id === "c1");
	await waitFor(() => events.find((e) => e.type === "stream.end" && e.channelId === chat.id));
	ws.close();
	const starts = events.filter((e) => e.type === "stream.tool_start");
	expect(starts.map((e) => e.toolCall.name).sort()).toEqual(["codemode", "list_agents", "read"]);
	expect(new Set(starts.map((e) => e.runId)).size).toBe(1);
	const ids = starts.map((e) => e.toolCall.id).sort();
	expect(ids).toEqual(["c1", "c1/c1", "c1/c2"]);
	expect(calls.map((call) => call.id).sort()).toEqual(ids);
	expect(calls.find((call) => call.name === "read")).toMatchObject({
		parentCallId: "c1",
		status: "done",
		arguments: { path: "manual.txt" },
	});
	expect(
		events
			.filter((e) => e.type === "stream.tool_end")
			.map((e) => e.toolCall.id)
			.sort(),
	).toEqual(ids);
	expect(result?.result).toContain("field guide");
	expect(result?.result).toContain(`[${project.id}] ${project.name}`);
	expect(result?.result).toContain("read only");
	const snapshot = async () =>
		(await api<import("@tome/shared").RecordedInstructions>(`/api/channels/${chat.id}/instructions`)).data;
	const saved = await snapshot();
	expect(saved.prompt).toBe(prompt);
	expect(saved.toolMenu).toMatch(/^Available tools: read, codemode\.\nScript tools: /);
	expect(menus[0]).toEqual(["codemode", "read"]);
	expect(prompt).toMatch(/Script tools: .+\./);
	const names = (prompt.match(/^Script tools: (.+)\.$/m)?.[1] ?? "").split(", ").sort();
	expect(names).toEqual(["list_agents", "ls", "read"]);
	expect(prompt).toContain("await searchTools(query)");
	await server.db.updateAgent(project.id, { enabledTools: ["read", "ls", "list_agents"] });
	faux.setResponses([
		(ctx) => {
			menus.push(
				getCurrentTools(ctx.messages)
					.map((t) => t.name)
					.sort(),
			);
			prompt = getCurrentSystemPrompt(ctx.messages);
			return fauxAssistantMessage("OK");
		},
	]);
	await server.runtime.sendMessage(chat.id, { content: "Check again." });
	await waitFor(async () => ((await server.runtime.isChannelRunning(chat.id)) ? undefined : true));
	expect((await snapshot()).prompt).toBe(prompt);
	expect(menus[1]).toEqual(["list_agents", "ls", "read"]);
	expect(prompt).not.toContain("Script tools:");
	expect(prompt).not.toContain("await searchTools(");
});

it("distinguishes missing search roots from an empty search result", async () => {
	const { server, faux } = await startServer();
	const agent = await server.db.createProject({ name: "Search", projectMachine: "", enabledTools: ["grep", "find"] });
	const chat = await server.runtime.createChannel({ agentId: agent.id, approvalMode: "auto_approve" });
	faux.setResponses([
		fauxAssistantMessage(
			[
				fauxToolCall("grep", { pattern: "text", path: "missing" }, { id: "text" }),
				fauxToolCall("find", { query: "*.txt", path: "missing" }, { id: "name" }),
				fauxToolCall("find", { query: "*.absent" }, { id: "empty" }),
			],
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage("Done"),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Search this project." });
	await waitFor(async () => ((await server.runtime.isChannelRunning(chat.id)) ? undefined : true), 4000);
	const calls = expectPresent(await server.runtime.getChannelDetail(chat.id)).messages.flatMap(
		(m) => m.toolCalls ?? [],
	);
	for (const id of ["text", "name"])
		expect(calls.find((c) => c.id === id)?.result).toMatch(/ENOENT|not found|no such file/i);
	expect(calls.find((c) => c.id === "empty")?.result).toContain("No files matched");
});

it("reports partial searches and rejects oversized artifacts without dropping smaller results", async () => {
	const { server, faux } = await startServer();
	const agent = await server.db.createProject({
		name: "Archive",
		projectMachine: "",
		enabledTools: ["grep", "find", "send_file"],
	});
	const chat = await server.runtime.createChannel({ agentId: agent.id, approvalMode: "auto_approve" });
	const root = agent.workspaceDir;
	mkdirSync(join(root, "deep/".repeat(12)), { recursive: true });
	writeFileSync(join(root, "data.txt"), "orders\r\nitem [1]\r\nend");
	writeFileSync(join(root, "notes.md"), "item [1] for internal review");
	writeFileSync(join(root, "large.log"), "");
	truncateSync(join(root, "large.log"), 21 * 1024 * 1024);
	faux.setResponses([
		fauxAssistantMessage(
			[
				fauxToolCall("grep", { pattern: "[1" }, { id: "literal" }),
				fauxToolCall("grep", { pattern: "[1]", literal: true, contextLines: 1, glob: "*.txt" }, { id: "nearby" }),
				fauxToolCall("grep", { pattern: "X", path: "large.log" }, { id: "large" }),
				fauxToolCall("find", { query: "*.txt" }, { id: "paths" }),
				fauxToolCall("send_file", { path: "large.log" }, { id: "share" }),
			],
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage("Done"),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Check the archive." });
	await waitFor(async () => ((await server.runtime.isChannelRunning(chat.id)) ? undefined : true), 6000);
	const calls = (await server.runtime.getChannelDetail(chat.id))?.messages.flatMap((m) => m.toolCalls ?? []);
	const result = (id: string) => calls?.find((c) => c.id === id)?.result;
	expect(result("literal")).toContain("item [1]");
	expect(result("nearby")).toContain("data.txt-1- orders\ndata.txt:2: item [1]\ndata.txt-3- end");
	expect(result("nearby")).not.toContain("notes.md");
	expect(result("large")).toContain("1 MiB");
	expect(result("paths")).toContain("data.txt");
	for (const id of ["literal", "paths"]) expect(result(id)).toContain("Search incomplete");
	expect(result("share")).toContain("20 MB");
});

it("stores shared files with the source media type even when their display names change", async () => {
	const { server, faux } = await startServer();
	const agent = await server.db.createProject({ name: "Files", projectMachine: "", enabledTools: ["send_file"] });
	const chat = await server.runtime.createChannel({ agentId: agent.id, approvalMode: "auto_approve" });
	const types = {
		PNG: "image/png",
		jpg: "image/jpeg",
		webp: "image/webp",
		avif: "image/avif",
		bmp: "image/bmp",
		gif: "image/gif",
		svg: "image/svg+xml",
		html: "text/html",
		pdf: "application/pdf",
		docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
		xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
		pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
		json: "application/json",
		md: "text/markdown",
		log: "text/plain",
		bin: "application/octet-stream",
	};
	const tools = Object.keys(types).map((ext) => {
		const path = `export.${ext}`;
		writeFileSync(join(agent.workspaceDir, path), "sample");
		return fauxToolCall("send_file", { path, label: `Copy of ${ext}` }, { id: `file-${ext}` });
	});
	faux.setResponses([fauxAssistantMessage(tools, { stopReason: "toolUse" }), fauxAssistantMessage("Shared")]);
	await server.runtime.sendMessage(chat.id, { content: "Send my exports." });
	await waitFor(async () => ((await server.runtime.isChannelRunning(chat.id)) ? undefined : true), 6000);
	const files = await server.db.listChatFiles("Copy of", "artifact");
	expect(files).toHaveLength(tools.length);
	for (const [ext, mimeType] of Object.entries(types)) {
		expect(files.find((f) => f.filename === `Copy of ${ext}`)).toMatchObject({
			mimeType,
			channelId: chat.id,
			sizeBytes: 6,
			modality: mimeType.startsWith("image/") && ext !== "svg" ? "image" : "document",
		});
	}
});

it("distinguishes incomplete scans from no matches at the content and file count limits", async () => {
	const { server, faux } = await startServer();
	const project = await server.db.createProject({ name: "Index", projectMachine: "", enabledTools: ["grep", "find"] });
	const chat = await server.runtime.createChannel({ agentId: project.id, approvalMode: "auto_approve" });
	for (let i = 0; i < 5001; i++) writeFileSync(join(project.workspaceDir, String(i)), "");
	faux.setResponses([
		fauxAssistantMessage(
			[
				fauxToolCall("grep", { pattern: "absent" }, { id: "text" }),
				fauxToolCall("find", { query: "absent" }, { id: "path" }),
			],
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage("Checked"),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Find absent" });
	await waitFor(async () => ((await server.runtime.isChannelRunning(chat.id)) ? undefined : true), 30_000);
	const results = (await server.runtime.getChannelDetail(chat.id))?.messages.flatMap((m) => m.toolCalls ?? []);
	for (const id of ["text", "path"]) expect(results?.find((c) => c.id === id)?.result).toContain("Search incomplete");
}, 60_000);

it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
	"warns about unreadable descendants and fails direct requests for them",
	async () => {
		const { server, faux } = await startServer();
		const project = await server.db.createProject({
			name: "Restricted",
			projectMachine: "",
			enabledTools: ["grep", "find"],
		});
		const chat = await server.runtime.createChannel({ agentId: project.id, approvalMode: "auto_approve" });
		const dir = join(project.workspaceDir, "locked"),
			file = join(project.workspaceDir, "hidden");
		mkdirSync(dir);
		writeFileSync(file, "secret");
		chmodSync(file, 0);
		chmodSync(dir, 0);
		try {
			faux.setResponses([
				fauxAssistantMessage(
					[
						fauxToolCall("grep", { pattern: "secret" }, { id: "text" }),
						fauxToolCall("find", { query: "not-present" }, { id: "path" }),
						fauxToolCall("grep", { pattern: "secret", path: "hidden" }, { id: "read" }),
						fauxToolCall("grep", { pattern: "secret", path: "locked" }, { id: "scan" }),
						fauxToolCall("find", { query: "missing", path: "locked" }, { id: "list" }),
					],
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage("Checked"),
			]);
			await server.runtime.sendMessage(chat.id, { content: "Search the folder" });
			await waitFor(async () => ((await server.runtime.isChannelRunning(chat.id)) ? undefined : true), 6000);
			const results = (await server.runtime.getChannelDetail(chat.id))?.messages.flatMap((m) => m.toolCalls ?? []);
			for (const id of ["text", "path"])
				expect(results?.find((c) => c.id === id)?.result).toContain("Search incomplete");
			for (const id of ["read", "scan", "list"]) expect(results?.find((c) => c.id === id)?.isError).toBe(true);
		} finally {
			chmodSync(dir, 0o700);
			chmodSync(file, 0o600);
		}
	},
);
