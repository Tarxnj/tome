import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { imageDimensions } from "@tome/images";
import { toolTurn } from "../../../test/support/tool-turn.js";
import { fauxAssistantMessage } from "@tome/ai";
import { mentionLabel, type ContextMention, type ExtensionSuggestion } from "@tome/shared";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { json, open, send } from "./live-notes.js";

const box = { type: "box", x: -20, y: 40, width: 150, height: 60, color: "blue", fill: "tint" };
const label = { type: "text", x: 0, y: 44, text: 'Check <labels> &\n"A"', size: 18 };
const end = { type: "ellipse", x: 250, y: 40, width: 150, height: 60, fill: "solid", rotation: 10 };
const arrow = { type: "arrow", x: 130, y: 60, endX: 250, endY: 60, both: true };

it("grants separate read and edit access to drawings and returns a real scoped picture to a model", async () => {
	const { host, chat, id, document, notes, owner } = await open("board");
	const run = (name: string, args: Parameters<typeof toolTurn>[3]) => toolTurn(host, chat.id, name, args);
	const grant = (revision: number, agent: string) =>
		notes({ action: "document-access", id, document, revision, agent }).then(json);
	const read = { id: document };
	const edit = { ...read, version: 0, add: [box, label, arrow, end] };
	expect((await run("read_board", {})).text).not.toContain("Field guide");
	expect((await run("read_board", read)).isError).toBe(true);
	await grant(1, "read");
	expect((await run("read_board", {})).text).toContain("Field guide");
	expect((await run("read_document", {})).text).not.toContain("Field guide");
	expect((await run("read_document", read)).isError).toBe(true);
	expect((await run("edit_board", edit)).isError).toBe(true);
	await grant(2, "edit");
	const drawn = await run("edit_board", edit);
	expect(drawn.isError, drawn.text).toBe(false);
	expect((await run("edit_board", edit)).isError).toBe(true);
	const frame = await json(await owner({ tab: randomUUID() }));
	expect(frame.items.map((item: { shape: object }) => item.shape)).toEqual(edit.add);
	const region = { x: -20, y: 30, width: 122, height: 80 };
	const view = await run("read_board", { ...read, region });
	expect(view.isError, view.text).toBe(false);
	expect(JSON.parse(view.text)).toMatchObject({ region, version: 1, items: [{ shape: box }, { shape: label }] });
	const img = view.content.find((part) => part.type === "image");
	expect(img?.mimeType).toBe("image/png");
	const bytes = Buffer.from(img?.data ?? "", "base64");
	expect(bytes.length).toBeGreaterThan(600);
	expect(imageDimensions(bytes, "image/png")).toBeDefined();
	expect((await run("read_board", { ...read, start: 1 })).isError).toBe(true);
	const item = frame.items[1].id;
	const replace = [{ id: item, shape: { ...label, text: "Done" } }];
	expect((await run("edit_board", { ...read, version: 1, replace, remove: [item] })).isError).toBe(true);
	expect((await run("edit_board", { ...read, version: 1, replace, remove: [frame.items[0].id] })).isError).toBe(false);
	expect((await run("read_board", { ...read, version: 1 })).isError).toBe(true);
	const data = await run("read_board", { ...read, picture: false });
	expect(data.content).toHaveLength(1);
	expect(JSON.parse(data.text)).toMatchObject({
		version: 2,
		items: [{ id: item, shape: { text: "Done" } }, { shape: arrow }, { shape: end }],
	});
	expect((await run("edit_document", { ...read, version: 2, find: "", replace: "Injected text" })).isError).toBe(true);
	await grant(3, "none");
	expect((await run("read_board", read)).isError).toBe(true);
}, 30000);

it("submits the chosen board through @ with a fresh picture and refuses stale or private data", async () => {
	const { host, chat, id, document, notes, owner, invite } = await open("board");
	const { runtime } = host.live;
	const choices = () => runtime.contextSuggestions(chat.id);
	const submit = (item: ExtensionSuggestion | Omit<Extract<ContextMention, { kind: "Board" }>, "start">) =>
		host.call(
			`/api/channels/${chat.id}/messages`,
			send({
				content: `Check ${mentionLabel(item)}`,
				mentions: [{ ...item, start: 6 }],
			}),
		);
	expect(await choices()).toEqual([]);
	await json(await notes({ action: "document-access", id, document, revision: 1, agent: "read" }));
	const blank = expectPresent((await choices())[0]);
	expect(blank).toMatchObject({ source: "tome-documents", name: "Field guide", id: document, includesImage: true });
	const tab = randomUUID();
	const { version, token } = await json(await owner({ tab }));
	const changes = [{ id: randomUUID(), version: 0, shape: label }];
	await json(await owner({ tab, version, token, batch: { id: randomUUID(), changes } }));
	expect((await submit(blank)).status).toBe(409);
	const changed = await submit({
		kind: "Board",
		id: document,
		name: blank.name,
		version,
		region: { x: 0, y: 0, width: 160, height: 160 },
	});
	expect(changed.status).toBe(409);
	expect(await changed.text()).toContain("Attach its current view again in Notes.");
	const fresh = expectPresent((await choices())[0]);
	let received: unknown;
	host.faux.setResponses([
		(context) => {
			received = context.messages.at(-1)?.content;
			return fauxAssistantMessage("I see the label.");
		},
	]);
	await json(await submit(fresh));
	await expect.poll(() => runtime.isChannelRunning(chat.id)).toBe(false);
	expect(received).toEqual([
		{ type: "text", text: expect.stringContaining("Check <labels>") },
		{ type: "image", mimeType: "image/png", data: expect.stringMatching(/^iVBOR/) },
	]);
	await json(await notes({ action: "document-access", id, document, revision: 2, agent: "none" }));
	expect(await choices()).toEqual([]);
	expect((await submit(fresh)).status).toBe(403);
	await json(await notes({ action: "document-access", id, document, revision: 3, agent: "read" }));
	await invite("Casey");
	expect(await choices()).toEqual([]);
	expect((await submit(fresh)).status).toBe(403);
}, 15000);

it("keeps large diagrams readable in versioned pages and reports any omitted marks", async () => {
	const { host, chat, document, notes, owner, id } = await open("board");
	await json(await notes({ action: "document-access", id, document, revision: 1, agent: "read" }));
	const tab = randomUUID();
	const { version, token } = await json(await owner({ tab }));
	const changes = Array.from({ length: 54 }, (_, i) => ({
		id: randomUUID(),
		version: 0,
		shape: { ...label, x: i * 200, text: String(i).padEnd(980, "a") },
	}));
	await json(await owner({ tab, version, token, batch: { id: randomUUID(), changes } }));
	const run = (input: { start?: number; version?: number }) =>
		toolTurn(host, chat.id, "read_board", { id: document, ...input }, 20_000);
	const first = await run({});
	expect(first.isError, first.text).toBe(false);
	const page = JSON.parse(first.text);
	expect(page).toMatchObject({ total: 54, omittedFromPicture: 14, version: 1 });
	expect(page.nextStart).toBe(page.items.length);
	expect(page.nextStart).toBeGreaterThan(0);
	expect((await run({ start: page.nextStart })).isError).toBe(true);
	const second = await run({ start: page.nextStart, version: page.version });
	expect(second.content).toHaveLength(1);
	expect(JSON.parse(second.text).items[0].id).toBe(changes.at(page.nextStart)?.id);
	const other = await host.live.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
	expect((await toolTurn(host, other.id, "read_board", { id: document })).isError).toBe(true);
}, 45_000);

it("creates an editable board in a private group and preserves ids in its result", async () => {
	const { host, chat, notes } = await open();
	const result = await toolTurn(host, chat.id, "create_board", { title: "Flow", add: [box, arrow] });
	expect(result.isError, result.text).toBe(false);
	const created = JSON.parse(result.text);
	expect(created).toMatchObject({ version: 1, title: "Flow", added: [expect.any(String), expect.any(String)] });
	const saved = await toolTurn(host, chat.id, "read_board", { id: created.id, picture: false });
	expect(JSON.parse(saved.text).items.map((item: { id: string }) => item.id)).toEqual(created.added);
	const groups = await json(await notes());
	expect(groups[1]).toMatchObject({
		access: "private",
		documents: [{ kind: "board", agent: "edit", id: created.id }],
	});
	const edit = await toolTurn(host, chat.id, "edit_board", { id: created.id, version: 1, remove: [randomUUID()] });
	expect(edit.isError).toBe(true);
	const again = await toolTurn(host, chat.id, "create_board", { title: "Empty" });
	expect(again.isError, again.text).toBe(false);
	expect(JSON.parse(again.text)).toMatchObject({ version: 0, title: "Empty" });
	expect((await json(await notes()))[1].documents).toHaveLength(2);
});
