import type { ToolExecutionApi } from "@tome/agent";
import type { SqliteExecutor } from "@tome/kit/sqlite";
import { newDocument, type StoredDocument } from "./documents.js";
import { AgentContextState, type AgentContextValue, type DocumentAssignment } from "../../../src/agent-context.js";

const assigned = ` FROM tome_app_documents d JOIN tome_app_notebooks n ON n.id=d.notebook
	WHERE n.channel=? AND d.agent!='none'`;
export const documentsForAgent = `${assigned} AND d.kind='text'`;
export const boardsForAgent = `${assigned} AND d.kind='board'`;

function forHelpers(access: StoredDocument["agent"]) {
	return access === "helpers-read" || access === "helpers-edit";
}

export async function assignDocument(
	tx: SqliteExecutor,
	ctx: AgentContextValue,
	id: string,
	tools: readonly string[],
): Promise<DocumentAssignment> {
	const doc = await tx.get<Pick<StoredDocument, "agent"> & { kind: string }>(
		`SELECT d.agent,d.kind ${assigned} AND d.id=?`,
		ctx.channelId,
		id,
	);
	const board = doc?.kind === "board";
	if (
		ctx.startedBy !== "user" ||
		!tools.includes(board ? "read_board" : "read_document") ||
		!doc ||
		!forHelpers(doc.agent)
	)
		throw new Error("Choose a document with subagent access in Notes.");
	return {
		id,
		channel: ctx.channelId,
		...(board && { kind: "board" }),
		access: doc.agent === "helpers-edit" && tools.includes(board ? "edit_board" : "edit_document") ? "edit" : "read",
	};
}

export async function current(api: ToolExecutionApi) {
	const ctx = await api.readState(AgentContextState);
	api.signal.throwIfAborted();
	if (ctx.startedBy === "user" && ctx.channelId) return { channel: ctx.channelId, helper: undefined, author: "tome" };
	if (ctx.startedBy === "subagent" && ctx.assignedDocument && !ctx.machine)
		return {
			channel: ctx.assignedDocument.channel,
			helper: ctx.assignedDocument,
			author: `tome · ${ctx.subagentRole ?? "subagent"}`,
		};
	throw new Error("Documents require their own conversation.");
}

export async function allowed(
	tx: SqliteExecutor,
	{ channel, helper }: Awaited<ReturnType<typeof current>>,
	id: string,
	kind: "text" | "board" = "text",
) {
	const doc = await tx.get<StoredDocument>(
		`SELECT d.* ${kind === "text" ? documentsForAgent : boardsForAgent} AND d.id=?`,
		channel,
		id,
	);
	if (!doc || (helper && ((helper.kind ?? "text") !== kind || helper.id !== id || !forHelpers(doc.agent))))
		throw new Error("That document is unavailable. The owner can enable agent access in Notes.");
	if (helper) doc.agent = helper.access === "edit" && doc.agent === "helpers-edit" ? "edit" : "read";
	return doc;
}

export function result(data: unknown) {
	return { output: [{ type: "text" as const, text: JSON.stringify(data) }] };
}

export function changed(
	{ id, title, version }: { id: string; title: string; version: number },
	additions?: readonly { id: string }[],
) {
	const document = { id, title, version };
	return {
		...result(additions?.length ? { ...document, added: additions.map((mark) => mark.id) } : document),
		details: { document },
	};
}

export async function createAgentDocument(
	tx: SqliteExecutor,
	scope: Awaited<ReturnType<typeof current>>,
	title: string,
	initial: string,
	kind?: "board",
) {
	const { channel, helper } = scope;
	if (helper) throw new Error("Only the main agent can create documents.");
	const group = await tx.get<{ id: string; revision: number }>(
		`SELECT n.id,n.revision FROM tome_app_notebooks n
   JOIN tome_app_documents d ON n.id=d.notebook WHERE n.channel=? AND n.access='private' AND n.title=?
   GROUP BY n.id HAVING count(*)<12 AND max(d.agent IN ('edit','helpers-edit')) ORDER BY n.rowid DESC LIMIT 1`,
		channel,
		kind === "board" ? "Boards" : "Documents",
	);
	const { document } = await newDocument(tx, channel, title, group, { initial, kind });
	return { id: document, title: title.trim(), version: 0 };
}
