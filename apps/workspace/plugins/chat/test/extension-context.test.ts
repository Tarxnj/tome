import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { defineTool } from "@tome/agent";
import { fauxAssistantMessage, fauxProvider, getCurrentTools } from "@tome/ai";
import type { ExtensionSuggestion } from "@tome/shared";
import { Type } from "typebox";
import { expect, it, vi } from "vitest";
import { useChatHost } from "../../../test/support/chat-host.js";
import { definePlugin, type AgentExtension, type ContextSource } from "../../../src/extensions/v1.js";

const { start, directory } = useChatHost();
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jBZYAAAAASUVORK5CYII=";
const image = { mimeType: "image/png", data: Buffer.from(png, "base64") };
const entry = { id: "one", name: "Site colors", revision: "host-only-1", includesImage: true } as const;
const card = { id: "two", name: "Project brief", revision: "host-only-2", includesImage: false } as const;

async function fixture(options: Parameters<typeof start>[0] = {}) {
	const { live, call, faux } = await start(options);
	const { db, runtime } = live;
	const agentId = "agent-tome";
	const tool = "read_design";
	const execute = vi.fn(async () => ({ output: [] }));
	const list = vi.fn<ContextSource["list"]>(() => [entry, card]);
	const read = vi.fn<ContextSource["read"]>((_scope, item) => {
		const text = "Keep the teal header.";
		return item.includesImage
			? { ...item, text, includesImage: true, image }
			: { ...item, text, includesImage: false };
	});
	const extension = {
		name: "design",
		tools: [defineTool({ name: tool, description: "Read saved designs.", parameters: Type.Object({}), execute })],
		contextSource: { tool, list, read },
	} satisfies AgentExtension;
	runtime.reloadExtensions([extension]);
	await db.updateAgent(agentId, { enabledTools: [tool] });
	const chat = await runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const url = (id: string) => `/api/channels/${id}`;
	const choices = async (id = chat.id): Promise<ExtensionSuggestion[]> => {
		const response = await call(`${url(id)}/context`);
		expect(response.status).toBe(200);
		return response.json();
	};
	const send = (selection: ExtensionSuggestion, extra = {}, id = chat.id) =>
		call(`${url(id)}/messages`, {
			method: "POST",
			body: JSON.stringify({
				content: `Review ${selection.name} (${selection.source})`,
				mentions: [{ ...selection, start: 7 }],
				...extra,
			}),
		});
	return { live, runtime, db, call, chat, faux, agentId, tool, choices, send, list, read, execute, extension };
}

it("offers labels only and includes authorized image and text exactly once in the submitted model context", async () => {
	const { choices, send, chat, faux, runtime, list, read, execute } = await fixture();
	const items = await choices();
	expect(items).toHaveLength(2);
	const selected = expectPresent(items[0]);
	expect(selected).toEqual({
		kind: "Extension",
		source: "design",
		id: entry.id,
		name: entry.name,
		includesImage: true,
		revision: expect.stringMatching(/^[0-9a-f]{64}$/),
	});
	expect(JSON.stringify(items)).not.toMatch(/host-only|teal|iVBOR/);
	expect(read).not.toHaveBeenCalled();
	expect(list.mock.calls[0]?.[0]).toMatchObject({
		channelId: chat.id,
		agentId: chat.agentId,
		profileId: chat.profileId,
	});
	let received: unknown;
	faux.setResponses([
		(ctx) => {
			received = ctx.messages.at(-1)?.content;
			return fauxAssistantMessage("Reviewed.");
		},
	]);
	const label = `${entry.name} (design)`;
	const body = {
		content: `${label} / ${label}`,
		mentions: [
			{ ...selected, start: 0 },
			{ ...selected, start: label.length + 3 },
		],
		requestId: "design-once",
	};
	expect((await send(selected, body)).status).toBe(200);
	await expect.poll(() => runtime.isChannelRunning(chat.id)).toBe(false);
	expect(received).toEqual([
		{ type: "text", text: expect.stringContaining("Keep the teal header.") },
		{ type: "image", data: png, mimeType: image.mimeType },
	]);
	expect(execute).not.toHaveBeenCalled();
	expect(read).toHaveBeenCalledTimes(1);
	const first = (await runtime.getChannelDetail(chat.id))?.messages[0];
	expect(first).toMatchObject({ content: body.content, mentions: body.mentions });
	expect(JSON.stringify(first)).not.toMatch(/host-only|teal|iVBOR/);
	runtime.reloadExtensions([]);
	expect((await send(selected, body)).status).toBe(200);
	expect((await send(selected)).status).toBe(403);
	expect(read).toHaveBeenCalledTimes(1);
});

it("binds each selection to its chat, revision, label, media kind and current extension", async () => {
	const { choices, send, chat, runtime, agentId, list, read } = await fixture();
	const selected = expectPresent((await choices())[1]);
	const other = await runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	expect((await send(selected, {}, other.id)).status).toBe(409);
	expect((await send({ ...selected, source: "missing" })).status).toBe(403);
	expect((await send({ ...selected, includesImage: true })).status).toBe(409);
	list.mockReturnValue([{ ...card, revision: "changed" }]);
	expect((await send(selected)).status).toBe(409);
	list.mockReturnValue([{ ...card, name: "Renamed" }]);
	const stale = await send(selected);
	expect(stale.status).toBe(409);
	expect(await stale.text()).toContain(card.name);
	list.mockReturnValue([card, card]);
	expect(await choices()).toEqual([]);
	expect((await send(selected)).status).toBe(403);
	expect(read).not.toHaveBeenCalled();
	expect((await runtime.getChannelDetail(chat.id))?.messages).toHaveLength(0);
});

it("does not consult a source when its tool, approval or private-chat grant is missing", async () => {
	const { choices, send, chat, runtime, agentId, tool, db, read, list, extension } = await fixture();
	const selected = expectPresent((await choices())[1]);
	list.mockClear();
	const blocked = async () => {
		expect(await choices()).toEqual([]);
		expect((await send(selected)).status).toBe(403);
		expect(read).not.toHaveBeenCalled();
		expect(list).not.toHaveBeenCalled();
	};
	await db.updateAgent(agentId, { enabledTools: [] });
	await blocked();
	await db.updateAgent(agentId, { enabledTools: [tool] });
	await db.updateChannel(chat.id, { approvalMode: "ask_always" });
	await blocked();
	await db.updateChannel(chat.id, { approvalMode: "auto_approve" });
	runtime.reloadExtensions([
		extension,
		{ name: "guard", approvalPolicy: () => ({ kind: "deny", reason: "No previews" }) },
	]);
	await blocked();
	runtime.reloadExtensions([extension]);
	await db.approvals.createRule({ agentId, toolName: tool, scopePattern: "*", decision: "deny" });
	await blocked();
});

it.each(["list", "read", "recheck"])(
	"reports a slow context %s without admitting a request or blaming access",
	async (phase) => {
		const { choices, send, list, read, runtime, chat, faux } = await fixture();
		const selected = expectPresent((await choices())[1]);
		const clock = new AbortController();
		const timeout = AbortSignal.timeout.bind(AbortSignal);
		const deadlines = vi
			.spyOn(AbortSignal, "timeout")
			.mockImplementation((ms) => (ms === 5_000 ? clock.signal : timeout(ms)));
		function expire(): never {
			clock.abort(new DOMException("Private provider details", "TimeoutError"));
			throw clock.signal.reason;
		}
		try {
			if (phase === "read") read.mockImplementationOnce(expire);
			else {
				if (phase === "recheck") list.mockReturnValueOnce([card]);
				list.mockImplementationOnce(expire);
			}
			const response = await send(selected);
			expect(response.status).toBe(504);
			expect(await response.json()).toEqual({
				error: "Attaching context timed out. Try again or remove the attachment.",
			});
			expect((await runtime.getChannelDetail(chat.id))?.messages).toHaveLength(0);
			expect(faux.state.callCount).toBe(0);
		} finally {
			deadlines.mockRestore();
		}
	},
);

it("rejects a changed grant during expansion without admitting the model request", async () => {
	const { choices, send, chat, runtime, agentId, db, read } = await fixture();
	const selected = expectPresent((await choices())[1]);
	read.mockImplementationOnce(async (_scope, item) => {
		await db.updateAgent(agentId, { enabledTools: [] });
		return { ...item, text: "Private note", includesImage: false };
	});
	expect((await send(selected)).status).toBe(403);
	expect((await runtime.getChannelDetail(chat.id))?.messages).toHaveLength(0);
});

it("rejects a different resolved identity, missing grants, invalid media and oversized context without leaking callback errors", async () => {
	const { choices, send, chat, runtime, read } = await fixture();
	const items = await choices();
	const picture = expectPresent(items[0]);
	const text = expectPresent(items[1]);
	read.mockReturnValueOnce(undefined);
	expect((await send(text)).status).toBe(403);
	read.mockReturnValueOnce({ ...card, id: "wrong", text: "replaced" });
	expect((await send(text)).status).toBe(409);
	read.mockImplementationOnce(() => {
		throw new Error("private content");
	});
	const failed = await send(text);
	expect(failed.status).toBe(403);
	expect(await failed.text()).not.toContain("private content");
	read.mockReturnValueOnce({ ...card, text: "x".repeat(6001) });
	expect((await send(text)).status).toBe(413);
	read.mockReturnValueOnce({ ...entry, text: "image", image: { ...image, mimeType: "image/jpeg" } });
	expect((await send(picture)).status).toBe(400);
	read.mockReturnValueOnce({
		...entry,
		text: "image",
		image: { ...image, data: new Uint8Array(20 * 1024 * 1024 + 1) },
	});
	expect((await send(picture)).status).toBe(413);
	expect((await runtime.getChannelDetail(chat.id))?.messages).toHaveLength(0);
});

it("respects the actual model override before reading any image and still admits text", async () => {
	const { live, chat, choices, send, runtime, read } = await fixture();
	const textOnly = fauxProvider({
		provider: "only-text",
		models: [{ id: "no-pictures", name: "Text only", input: ["text"] }],
	});
	live.auth.models.setProvider(textOnly.provider);
	const model = { provider: "only-text", modelId: "no-pictures" };
	const items = await choices();
	expect((await send(expectPresent(items[0]), model)).status).toBe(400);
	expect(read).not.toHaveBeenCalled();
	let last: unknown;
	textOnly.setResponses([
		(ctx) => {
			last = ctx.messages.at(-1)?.content;
			return fauxAssistantMessage("Checked.");
		},
	]);
	expect((await send(expectPresent(items[1]), model)).status).toBe(200);
	await expect.poll(() => runtime.isChannelRunning(chat.id)).toBe(false);
	expect(last).toContain("Keep the teal header.");
});

it("rejects a context source unless its extension owns the named tool", async () => {
	const { runtime, extension, choices } = await fixture();
	expect(() =>
		runtime.reloadExtensions([{ ...extension, contextSource: { ...extension.contextSource, tool: "read" } }]),
	).toThrow(/context/i);
	expect(await choices()).toHaveLength(2);
});

it("blocks a selected resource in shared chats and automation requests", async () => {
	const { choices, send, chat, runtime, list, read, call, agentId } = await fixture({
		phone: { origin: "https://owner.example.test", port: 0, sharing: true },
	});
	const selected = expectPresent((await choices())[1]);
	list.mockClear();
	const restricted = await runtime.createChannel({ agentId, approvalMode: "auto_approve", readOnly: true });
	expect(await choices(restricted.id)).toEqual([]);
	await expect(
		runtime.sendMessage(
			chat.id,
			{ content: `${card.name} (design)`, mentions: [{ ...selected, start: 0 }] },
			"automation",
		),
	).rejects.toThrow(/owner/);
	expect(
		(
			await call(`/api/channels/${chat.id}/sharing`, {
				method: "POST",
				body: JSON.stringify({ role: "viewer", name: "Viewer" }),
			})
		).ok,
	).toBe(true);
	expect(await choices()).toEqual([]);
	expect((await send(selected)).status).toBe(403);
	expect(list).not.toHaveBeenCalled();
	expect(read).not.toHaveBeenCalled();
});

it.runIf(process.platform === "linux" && existsSync("/usr/bin/bwrap"))(
	"keeps isolated workspaces out of context source discovery",
	async () => {
		const plugin = join(directory(), "local.mjs");
		await writeFile(
			plugin,
			`export default {
		name:"design",
		tools:[{name:"read_design",description:"Read",parameters:{type:"object",properties:{}},execute:async()=>({output:[]})}],
		contextSource:{tool:"read_design",list:()=>[${JSON.stringify(card)}],read:()=>undefined}
	}`,
		);
		const { live, call } = await start({ isolateWorkspaces: true, useLock: true, extensionFiles: [plugin] });
		const change = await call("/api/plugin-packages", {
			method: "POST",
			body: JSON.stringify({ action: "discard", stage: "0".repeat(36) }),
		});
		expect(change.status).toBe(409);
		expect(await change.text()).toContain("Live module changes are unavailable");
		const agentId = "agent-tome";
		await live.db.updateAgent(agentId, { enabledTools: ["read_design"] });
		const chat = await live.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
		expect(live.runtime.extensionTools).toContain("read_design");
		const response = await call(`/api/channels/${chat.id}/context`);
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual([]);
	},
);

it("applies read policies to individual suggestions and checks all selected identities before the first read", async () => {
	const { choices, send, list, read, runtime, extension } = await fixture();
	const [picture, text] = await choices();
	const policy: AgentExtension = {
		name: "hideone",
		approvalPolicy: ({ args }) =>
			args.context === "read" && args.id === card.id ? { kind: "ask", reason: "Private" } : undefined,
	};
	runtime.reloadExtensions([extension, policy]);
	expect(await choices()).toEqual([picture]);
	expect((await send(expectPresent(text))).status).toBe(403);
	runtime.reloadExtensions([extension]);
	list.mockReturnValue([entry, { ...card, revision: "new" }]);
	const prefix = `${entry.name} (design) `;
	expect(
		(
			await send(expectPresent(picture), {
				content: `${prefix}${card.name} (design)`,
				mentions: [
					{ ...picture, start: 0 },
					{ ...text, start: prefix.length },
				],
			})
		).status,
	).toBe(409);
	expect(read).not.toHaveBeenCalled();
});

it("does not read after a tool grant disappears while the source is listing choices", async () => {
	const { choices, send, list, read, db, agentId } = await fixture();
	const selected = expectPresent((await choices())[1]);
	list.mockImplementationOnce(async () => {
		await db.updateAgent(agentId, { enabledTools: [] });
		return [card];
	});
	expect((await send(selected)).status).toBe(403);
	expect(read).not.toHaveBeenCalled();
});

it("requires a new selection after replacing a source even when its visible name and item revision are reused", async () => {
	const { choices, send, read, runtime, extension } = await fixture();
	const selected = expectPresent((await choices())[1]);
	runtime.reloadExtensions([{ ...extension, contextSource: { ...extension.contextSource } }]);
	expect((await send(selected)).status).toBe(409);
	expect(expectPresent((await choices())[1]).revision).not.toEqual(selected.revision);
	expect(read).not.toHaveBeenCalled();
});

it("budgets UTF-8 bytes across selected resources and ignores a malformed directory without exposing callback errors", async () => {
	const { choices, send, list, read } = await fixture();
	const other = { ...card, id: "three" };
	list.mockReturnValue([card, other]);
	read.mockImplementation((_scope, item) => ({ ...item, text: "漢".repeat(5000), includesImage: false }));
	const [first, second] = await choices();
	const label = `${card.name} (design)`;
	expect(
		(
			await send(expectPresent(first), {
				content: `${label} ${label}`,
				mentions: [
					{ ...first, start: 0 },
					{ ...second, start: label.length + 1 },
				],
			})
		).status,
	).toBe(413);
	list.mockImplementationOnce(() => {
		throw new Error("Private");
	});
	expect(await choices()).toEqual([]);
	list.mockReturnValue(Array.from({ length: 33 }, (_, n) => ({ ...card, id: String(n) })));
	expect(await choices()).toEqual([]);
});

it("numbers uploaded images after selected context and enforces their combined count", async () => {
	const { chat, runtime, faux, send, choices, call, list } = await fixture();
	const upload = await call("/api/attachments", {
		method: "POST",
		body: JSON.stringify({
			filename: "sketch.png",
			mimeType: "image/png",
			dataBase64: png,
			channelId: chat.id,
		}),
	});
	expect(upload.status).toBe(201);
	const attachmentIds = [(await upload.json()).id];
	list.mockReturnValue(Array.from({ length: 6 }, (_, i) => ({ ...entry, id: String(i) })));
	const all = await choices();
	const selected = expectPresent(all[0]);
	const label = `${selected.name} (design)`;
	const mentions = all.map((item, i) => ({ ...item, start: i * (label.length + 1) }));
	const content = all.map(() => label).join(" ");
	expect((await send(selected, { content, mentions, attachmentIds })).status).toBe(413);
	expect((await runtime.getChannelDetail(chat.id))?.messages).toEqual([]);
	let request: unknown;
	faux.setResponses([
		(ctx) => {
			request = ctx.messages.at(-1)?.content;
			return fauxAssistantMessage("Done.");
		},
	]);
	expect((await send(selected, { attachmentIds })).status).toBe(200);
	await expect.poll(() => runtime.isChannelRunning(chat.id)).toBe(false);
	const part = { type: "image", mimeType: "image/png", data: png };
	expect(request).toEqual([{ type: "text", text: expect.stringMatching(/"image":1.*\[Image 2:/s) }, part, part]);
});

it("holds a live plugin open during a read and rejects the result after replacement", async () => {
	const entered = Promise.withResolvers<void>();
	const resume = Promise.withResolvers<void>();
	const retired: string[] = [];
	const tool = "read_design";
	const plugin = (version: string) =>
		definePlugin({
			name: "design",
			version,
			reload: "live",
			start: () => ({
				close: () => {
					retired.push(version);
				},
			}),
			agent: {
				tools: [
					defineTool({
						name: tool,
						description: "Read design.",
						parameters: Type.Object({}),
						execute: async () => ({ output: [] }),
					}),
				],
				contextSource: {
					tool,
					list: () => [card],
					async read() {
						entered.resolve();
						await resume.promise;
						return { ...card, text: "Previously approved." };
					},
				},
			},
		});
	const { live, call } = await start({ appExtensions: [plugin("first")] });
	const agentId = "agent-tome";
	await live.db.updateAgent(agentId, { enabledTools: [tool] });
	const chat = await live.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const choices = () => live.runtime.contextSuggestions(chat.id);
	const selected = expectPresent((await choices())[0]);
	const submitted = call(`/api/channels/${chat.id}/messages`, {
		method: "POST",
		body: JSON.stringify({
			content: `${card.name} (design)`,
			mentions: [{ ...selected, start: 0 }],
		}),
	});
	try {
		await entered.promise;
		const swapping = live.reloadApp(plugin("second"));
		await expect.poll(async () => (await choices())[0]?.revision).not.toBe(selected.revision);
		expect(retired).toEqual([]);
		resume.resolve();
		await swapping;
		expect(retired).toEqual(["first"]);
		expect((await submitted).status).toBe(409);
		expect((await live.runtime.getChannelDetail(chat.id))?.messages).toEqual([]);
	} finally {
		resume.resolve();
	}
});

it("requires both the project and its selected profile to retain the source tool", async () => {
	const { live, db, tool, runtime, list, read, send, choices } = await fixture();
	const profile = await db.createProfile({ name: "Design reviewer" });
	const project = await db.createProject({ name: "Website", projectMachine: "", enabledTools: [tool] });
	await db.updateAgent(profile.id, { enabledTools: [tool] });
	const chat = await runtime.createChannel({
		agentId: project.id,
		profileId: profile.id,
		approvalMode: "auto_approve",
	});
	expect((await fetch(`${live.url}/api/channels/${chat.id}/context`)).status).toBe(401);
	expect(list).not.toHaveBeenCalled();
	const selected = expectPresent((await choices(chat.id))[1]);
	expect(list.mock.calls[0]?.[0]).toMatchObject({ agentId: project.id, profileId: profile.id, channelId: chat.id });
	list.mockClear();
	for (const agent of [project, profile]) {
		await db.updateAgent(agent.id, { enabledTools: [] });
		expect(await choices(chat.id)).toEqual([]);
		expect((await send(selected, {}, chat.id)).status).toBe(403);
		await db.updateAgent(agent.id, { enabledTools: [tool] });
	}
	expect(list).not.toHaveBeenCalled();
	expect(read).not.toHaveBeenCalled();
});

it("honors managed confirmation even in an automatically approved chat with a prior allowance", async () => {
	const policyFile = join(directory(), "policy.json");
	const update = (scopes: unknown) => writeFile(policyFile, JSON.stringify({ version: 1, label: "Example", scopes }));
	await update({});
	const { choices, send, agentId, tool, db, list, read, call } = await fixture({ policyFile });
	await db.approvals.createRule({ agentId, toolName: tool, scopePattern: "*", decision: "allow" });
	const selected = expectPresent((await choices())[1]);
	list.mockClear();
	await update({ workspace: { locks: { askFirst: true } } });
	expect((await call("/api/managed-policy/reload", { method: "POST" })).status).toBe(200);
	expect(await choices()).toEqual([]);
	expect((await send(selected)).status).toBe(403);
	expect(list).not.toHaveBeenCalled();
	expect(read).not.toHaveBeenCalled();
});

it.each(["rename", "revocation"])("rechecks chat access after a concurrent %s", async (change) => {
	const { chat, agentId, tool, db, runtime, choices, read, send } = await fixture();
	await db.updateAgent(agentId, { enabledTools: [tool, "search_history"] });
	const earlier = await runtime.createChannel({ agentId });
	await db.updateChannel(earlier.id, { summary: "Journal" });
	const selected = expectPresent((await choices())[1]);
	const prefix = `${selected.name} (design) and `;
	read.mockImplementationOnce(async () => {
		if (change === "rename") await db.updateChannel(earlier.id, { summary: "Updated" });
		else await db.updateAgent(agentId, { enabledTools: [tool] });
		return { ...card, text: "Selected palette." };
	});
	const result = await send(selected, {
		content: `${prefix}Journal (chat)`,
		mentions: [
			{ ...selected, start: 0 },
			{ kind: "Chat", id: earlier.id, name: "Journal", start: prefix.length },
		],
	});
	expect(result.status).toBe(change === "rename" ? 409 : 403);
	expect((await runtime.getChannelDetail(chat.id))?.messages).toEqual([]);
});

it("resolves files and confirms the reviewed template after an asynchronous plugin lookup", async () => {
	const { chat, agentId, tool, db, runtime, choices, read, send, call, faux } = await fixture();
	const profile = expectPresent(await db.updateAgent(agentId, { enabledTools: [tool, "read"] }));
	const prompts = join(profile.workspaceDir, ".tome", "prompts");
	await mkdir(prompts, { recursive: true });
	const file = join(prompts, "review.md");
	await writeFile(file, "Review {{*}}");
	await writeFile(join(profile.workspaceDir, "brief.txt"), "Private file content.");
	const [prompt] = await (await call(`/api/skills/templates/${agentId}?channelId=${chat.id}`)).json();
	const selected = expectPresent((await choices())[1]);
	read.mockImplementationOnce(async () => {
		await writeFile(file, "Rewrite {{*}}");
		return { ...card, text: "Current colors." };
	});
	expect((await send(selected, { skillSlug: "review", templateRevision: prompt.template.revision })).status).toBe(409);
	read.mockImplementationOnce(async () => {
		await db.updateAgent(agentId, { enabledTools: [tool] });
		return { ...card, text: "Current colors." };
	});
	let sent: unknown;
	let names: string[] = [];
	faux.setResponses([
		(ctx) => {
			sent = ctx.messages.at(-1)?.content;
			names = getCurrentTools(ctx.messages).map((item) => item.name);
			return fauxAssistantMessage("Checked.");
		},
	]);
	expect((await send(selected, { content: `Review ${card.name} (design) @brief.txt` })).status).toBe(200);
	await expect.poll(() => runtime.isChannelRunning(chat.id)).toBe(false);
	expect(sent).toContain("Current colors.");
	expect(sent).not.toContain("Private file content.");
	expect(names).toContain(tool);
	expect(names).not.toContain("read");
});
