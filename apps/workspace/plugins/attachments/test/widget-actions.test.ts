import { randomUUID } from "node:crypto";
import { defineExtension, wrapTool } from "@tome/agent";
import { AgentContextState } from "../../../src/agent-context.js";
import { writeFile } from "node:fs/promises";
import { expect, it, vi } from "vitest";
import { useChatHost } from "../../../test/support/chat-host.js";
import { toolTurn } from "../../../test/support/tool-turn.js";
import { saveAttachment } from "../server/save-attachment.js";
import { readWidgetState, saveWidgetState } from "../server/widgets.js";
import { widgetActions } from "../server/widget-actions.js";

const { start } = useChatHost();
const action = { name: "double", input: "number", output: "number" };
const agentId = "agent-tome";

async function fixture(disabled = false) {
	const host = await start({ disabledExtensions: disabled ? ["codemode", "widgets"] : ["codemode"] });
	const {
		live: { db, runtime },
	} = host;
	const chat = await runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const file = await saveAttachment(
		db,
		{ channelId: chat.id, origin: "artifact", filename: "board.html", mimeType: "text/html" },
		Buffer.from('<!-- tome {"id":"board","name":"Board","views":["widget"]} --><h2>Board</h2>'),
	);
	const session = randomUUID();
	const post = (packet: object) =>
		host.call(`/api/attachments/${file.id}/widget/actions`, {
			method: "POST",
			body: JSON.stringify({ session, ...packet }),
			headers: { "content-type": "application/json" },
		});
	const enable = () => post({ action: "enable", actions: [action] });
	const poll = async () => {
		const response = await post({ action: "poll" });
		expect(response.status).toBe(200);
		return (await response.json()).request;
	};
	const call = (request?: Parameters<typeof toolTurn>[3]) =>
		toolTurn(host, chat.id, "widget_action", request ? { request } : {});
	const grant = () => db.updateAgent(agentId, { enabledTools: ["widget_action"] });
	const open = async () => {
		await grant();
		expect((await enable()).status).toBe(200);
		const list = await call();
		expect(list.isError).toBe(false);
		const [{ widget }] = JSON.parse(list.text);
		return { widget, name: action.name, value: 5 };
	};
	const ready = () =>
		vi.waitFor(async () => {
			const item = await poll();
			expect(item).toBeDefined();
			return item;
		});
	return { host, file, post, poll, ready, enable, grant, open, call, chat };
}

it("omits the agent tool and its endpoint when the widget tool group is disabled", async () => {
	const { host, grant, enable, chat } = await fixture(true);
	const agent = await grant();
	if (!agent) throw new Error("Missing profile");
	expect(await host.live.runtime.availableTools(agent, false, true, undefined, chat.id)).not.toContain(
		"widget_action",
	);
	expect((await enable()).status).toBe(404);
});

it("rejects oversized or invalid packets and a changed widget file before enabling actions", async () => {
	const { file, post, grant, enable } = await fixture();
	await grant();
	expect((await post({ action: "enable", actions: Array(9).fill(action) })).status).toBe(400);
	expect((await post({ action: "enable", actions: [{ ...action, output: "object" }] })).status).toBe(400);
	expect((await post({ action: "result", id: randomUUID(), value: "x".repeat(16 * 1024) })).status).toBe(413);
	await writeFile(file.diskPath, "<h1>Updated</h1>");
	expect((await enable()).status).toBe(404);
});

it("lists only enabled actions in the same chat and permits one reviewed execution with a typed result", async () => {
	const { host, post, poll, enable, grant, call, chat } = await fixture();
	expect((await enable()).status).toBe(403);
	await grant();
	expect((await call()).text).toBe("[]");
	expect((await post({ action: "enable", actions: [action, action] })).status).toBe(400);
	expect((await post({ action: "enable", actions: [{ ...action, name: "arbitrary code" }] })).status).toBe(400);
	expect((await enable()).status).toBe(200);
	expect((await enable()).status).toBe(409);
	expect((await post({ action: "poll", session: randomUUID() })).status).toBe(409);
	const list = JSON.parse((await call()).text);
	expect(list).toMatchObject([{ filename: "board.html", actions: [action] }]);
	const request = { widget: list[0].widget, name: "double", value: 7 };
	const second = await host.live.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	expect((await toolTurn(host, second.id, "widget_action", {})).text).toBe("[]");
	expect((await toolTurn(host, second.id, "widget_action", { request })).isError).toBe(true);
	expect((await call({ ...request, value: "7" })).isError).toBe(true);
	expect((await call({ ...request, name: "unknown" })).isError).toBe(true);
	expect((await call({ ...request, value: {} })).isError).toBe(true);
	expect(await poll()).toBeUndefined();
	const result = call(request);
	const { id } = await vi.waitFor(async () => {
		const item = await poll();
		expect(item).toMatchObject({ name: "double", value: 7, running: false });
		return item;
	});
	expect((await post({ action: "result", id, value: 14 })).status).toBe(409);
	expect((await post({ action: "run", id })).status).toBe(200);
	expect((await post({ action: "run", id })).status).toBe(409);
	expect((await poll()).running).toBe(true);
	expect((await post({ action: "result", id, value: 14 })).status).toBe(200);
	expect((await post({ action: "result", id, value: 14 })).status).toBe(409);
	const answer = await result;
	expect(answer.isError).toBe(false);
	expect(JSON.parse(answer.text)).toEqual({ name: "double", value: 14 });
	await post({ action: "stop" });
	expect((await call(request)).isError).toBe(true);
	const { db, runtime } = host.live;
	const agent = await db.getAgent(agentId);
	if (!agent) throw new Error("Missing profile");
	expect(await runtime.availableTools(agent, false, false)).not.toContain("widget_action");
	expect(await runtime.availableTools(agent, true, true, undefined, chat.id)).not.toContain("widget_action");
});

it.each([
	"decline",
	"failed",
	"wrong result",
	"cancel",
	"disable",
	"changed file",
	"delete",
	"stop",
	"idle",
	"expired",
] as const)("clears the owner prompt after %s and cannot replay an old approval", async (outcome) => {
	const { host, file, open, post, poll, chat, ready } = await fixture();
	const request = await open();
	const call = { channel: chat.id, conversation: chat.runtimeConversationId, request };
	const controller = new AbortController();
	const invoke = widgetActions(host.live.db).request;
	const result = invoke(call, controller.signal).catch((error: unknown) => error);
	const { id } = await ready();
	await expect(invoke(call, controller.signal)).rejects.toThrow("pending");
	if (outcome === "cancel") controller.abort();
	else if (outcome === "delete") expect(await host.live.runtime.deleteChannel(chat.id)).toBe(true);
	else if (outcome === "changed file") {
		await writeFile(file.diskPath, "<h1>Updated</h1>");
		expect((await post({ action: "run", id })).status).toBe(404);
	} else if (outcome === "disable") {
		await host.live.db.updateAgent(agentId, { enabledTools: [] });
		expect((await post({ action: "run", id })).status).toBe(403);
	} else if (outcome === "wrong result" || outcome === "failed") {
		expect((await post({ action: "run", id })).status).toBe(200);
		if (outcome === "failed") expect((await post({ action: "failed", id })).status).toBe(200);
		else expect((await post({ action: "result", id, value: "fourteen" })).status).toBe(400);
	} else if (outcome === "idle" || outcome === "expired") {
		const now = Date.now();
		const clock = vi.spyOn(Date, "now");
		try {
			if (outcome === "idle") {
				clock.mockReturnValue(now + 11_000);
				expect((await post({ action: "poll" })).status).toBe(409);
			} else {
				for (let offset = 8000; offset < 60_000; offset += 8000) {
					clock.mockReturnValue(now + offset);
					expect((await poll()).id).toBe(id);
				}
				clock.mockReturnValue(now + 60_001);
				expect(await poll()).toBeUndefined();
			}
		} finally {
			clock.mockRestore();
		}
	} else expect((await post(outcome === "decline" ? { action: "decline", id } : { action: "stop" })).status).toBe(200);
	expect(await result).toBeInstanceOf(Error);
	expect((await post({ action: "run", id })).status).toBe(409);
});

it("honors tool restrictions applied between approval and a widget action", async () => {
	const restrict = wrapTool("widget_action", (tool) => ({
		...tool,
		async execute(args, api, context) {
			await api.updateState(AgentContextState, (state) => ({ ...state, allowedTools: ["read"] }));
			return tool.execute(args, api, context);
		},
	}));
	const host = await start({
		disabledExtensions: ["codemode"],
		extensions: [defineExtension({ name: "limits", wraps: [restrict] })],
	});
	await host.live.db.updateAgent(agentId, { enabledTools: ["widget_action"] });
	const chat = await host.live.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	expect(await toolTurn(host, chat.id, "widget_action", {})).toMatchObject({
		isError: true,
		text: expect.stringContaining("editable local chat"),
	});
});

it.each(["frame", "review"])(
	"settles a forgotten %s even when the user never answers",
	async (timeout) => {
		const { host, open, chat, poll, post } = await fixture();
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
		try {
			const request = await open();
			const result = widgetActions(host.live.db)
				.request(
					{ channel: chat.id, conversation: chat.runtimeConversationId, request },
					new AbortController().signal,
				)
				.catch((error: unknown) => error);
			const id = await vi.waitUntil(async () => (await poll())?.id);
			if (timeout === "review") {
				for (let i = 0; i < 7; i++) {
					await vi.advanceTimersByTimeAsync(8000);
					expect((await poll()).id).toBe(id);
				}
				await vi.advanceTimersByTimeAsync(4000);
			} else await vi.advanceTimersByTimeAsync(10001);
			expect(await result).toBeInstanceOf(Error);
			expect((await post({ action: "run", id })).status).toBe(409);
		} finally {
			vi.useRealTimers();
		}
	},
	15000,
);

it("reviews the exact source and saved value, then commits a batch once against the approved revision", async () => {
	const { host, file, poll, post, call, open, ready } = await fixture();
	const { widget } = await open();
	const saved = () => readWidgetState(host.live.db.sqlite, file.id);
	const review = async (request: object, action = "run") => {
		const result = call({ widget, ...request });
		const pending = await ready();
		expect((await post({ action, id: pending.id })).status).toBe(200);
		return { reply: await result, pending };
	};
	const source = await review({ read: "source" });
	expect(source.pending.review).toBe("source");
	expect(source.pending.text).toContain("<h2>Board</h2>");
	expect(source.reply.text).toBe(source.pending.text);
	const state = await review({ read: "state" });
	expect(JSON.parse(state.reply.text)).toMatchObject({ revision: 0, text: "{}" });
	const label = "Report\u202ecsv\u2066 \u061cת";
	const patch = {
		revision: 0,
		edits: JSON.stringify([
			["set", ["label"], label],
			["set", ["open"], false],
			["set", ["items"], [1, 2]],
		]),
	};
	const declined = await review(patch, "decline");
	expect(declined.reply.isError).toBe(true);
	expect(await saved()).toEqual({ json: "{}", revision: 0 });
	const accepted = await review(patch);
	expect(accepted.pending.review).toBe("changes");
	expect(accepted.pending.text).toContain("Report\\u202ecsv\\u2066 \\u061cת");
	expect(JSON.parse(accepted.pending.text)).toEqual({ revision: 0, edits: JSON.parse(patch.edits) });
	expect(JSON.parse(accepted.reply.text)).toEqual({ revision: 1 });
	expect(JSON.parse((await saved()).json)).toEqual({ label, open: false, items: [1, 2] });
	expect((await post({ action: "run", id: accepted.pending.id })).status).toBe(409);
	expect((await call({ widget, ...patch })).isError).toBe(true);
	for (const edits of ["broken", "[]", '[["set",["open"],true],["remove",["missing"]]]']) {
		expect((await call({ widget, revision: 1, edits })).isError).toBe(true);
	}
	expect(await saved()).toMatchObject({ revision: 1 });
	expect(await poll()).toBeUndefined();
});

it("does not overwrite work saved during a review or send the wrong page of a changing value", async () => {
	const { host, file, ready, post, call, open } = await fixture();
	const { widget } = await open();
	const db = host.live.db.sqlite;
	const large = JSON.stringify({ values: "🙂".repeat(4500) });
	await saveWidgetState(db, file.id, 0, large, "{}");
	const page = call({ widget, read: "state" });
	const start = await ready();
	const first = JSON.parse(start.text);
	expect(first.next).toBe(8191);
	expect(first.text.isWellFormed()).toBe(true);
	expect((await post({ action: "run", id: start.id })).status).toBe(200);
	expect((await page).text).toBe(start.text);
	const next = { widget, read: "state", revision: 1, offset: first.next };
	expect((await call({ widget, read: "state", offset: first.next })).isError).toBe(true);
	expect((await call({ ...next, offset: first.next + 1 })).isError).toBe(true);
	const another = call(next);
	const preview = await ready();
	expect(first.text + JSON.parse(preview.text).text).toBe(large);
	expect((await post({ action: "run", id: preview.id })).status).toBe(200);
	expect((await another).text).toBe(preview.text);
	const pending = call({ widget, revision: 1, edits: '[["set", ["key"], true]]' });
	const change = await ready();
	await saveWidgetState(db, file.id, 1, '{"done":true}', large);
	expect((await post({ action: "run", id: change.id })).status).toBe(409);
	expect((await pending).isError).toBe(true);
	expect((await call(next)).isError).toBe(true);
	expect((await call({ widget, read: "source", offset: 100000 })).isError).toBe(true);
	expect(await readWidgetState(db, file.id)).toEqual({ json: '{"done":true}', revision: 2 });
});
it("lets the agent request only the small display report the owner chooses to send", async () => {
	const { post, grant, call, ready } = await fixture();
	await grant();
	expect((await post({ action: "enable", actions: [] })).status).toBe(200);
	const [{ widget }] = JSON.parse((await call()).text);
	const ask = call({ widget, read: "display" });
	const { id, review } = await ready();
	expect(review).toBe("display");
	expect((await post({ action: "run", id })).status).toBe(409);
	const report = { width: 320, height: 240, visible: true, errors: ["Line 12: missing value"] };
	const send = (text: string) => post({ action: "display", id, text });
	for (const item of [
		"not json",
		JSON.stringify({ ...report, errors: ["x".repeat(161)] }),
		JSON.stringify({ ...report, extra: true }),
	]) {
		expect((await send(item)).status).toBe(400);
	}
	expect((await send(JSON.stringify(report))).status).toBe(200);
	expect(JSON.parse((await ask).text)).toEqual(report);
	expect((await send(JSON.stringify(report))).status).toBe(409);
	const local = call({ widget, read: "state" });
	const state = await ready();
	expect((await post({ action: "display", id: state.id, text: JSON.stringify(report) })).status).toBe(409);
	expect((await post({ action: "decline", id: state.id })).status).toBe(200);
	expect((await local).isError).toBe(true);
});

it("rejects a small edit that would overflow a saved widget without showing an impossible proposal", async () => {
	const { host, file, open, call, poll } = await fixture();
	const { widget } = await open();
	const json = JSON.stringify({ many: "é".repeat(524280) });
	await saveWidgetState(host.live.db.sqlite, file.id, 0, json, "{}");
	const result = await call({ widget, revision: 1, edits: JSON.stringify([["set", ["extra"], 12]]) });
	expect(result.isError).toBe(true);
	expect(result.text).toContain("1 MiB");
	expect(await poll()).toBeUndefined();
	expect((await readWidgetState(host.live.db.sqlite, file.id)).revision).toBe(1);
});
it("retains only one review when two reads arrive together and resolves it on chat close", async () => {
	const { host, open, chat, ready, poll } = await fixture();
	const { widget } = await open();
	const actions = widgetActions(host.live.db);
	const send = () =>
		actions
			.request(
				{ channel: chat.id, conversation: chat.runtimeConversationId, request: { widget, read: "source" } },
				new AbortController().signal,
			)
			.catch((error: unknown) => error);
	const both = [send(), send()];
	const result = await Promise.race(both);
	expect(result).toBeInstanceOf(Error);
	actions.clear("different-chat");
	const request = await ready();
	expect((await poll()).id).toBe(request.id);
	actions.clear(chat.id);
	for (const error of await Promise.all(both)) expect(error).toBeInstanceOf(Error);
});
