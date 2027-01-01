import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { Type, type Static } from "typebox";
import type { MachineReview, MachineReceipt } from "@tome/shared";
import type { MachineNetwork } from "@tome/tunnel";
import { HttpError, parseSchema } from "@tome/kit/http";
import type { TomeDb } from "../../../src/storage/database.js";
import type { WorkspaceRuntime } from "../../../src/workspace-runtime.js";
import { sha256Hex } from "../../../src/security.js";
import { historyExcerpt, importedChannel } from "../../chat/server/channel-lifecycle.js";
import { idleChat } from "../../a2a/server/thread-copy.js";
import { Upload, captureUploads, restoreUploads, maxUploads } from "./transfer-uploads.js";
import { captureGit, GitSnapshot, restoreGit } from "./git-transfer.js";

export const Digest = Type.String({ pattern: "^[0-9a-f]{64}$" });
export const Receipt = Type.Object({ id: Type.String({ minLength: 1, maxLength: 128 }) });
const maxTurns = 2000;
const maxText = 512000;
const maxBytes = 15 * 1024 * 1024;
const Package = Type.Object({
	uploads: Type.Optional(Type.Array(Upload, { maxItems: maxUploads })),
	source: Type.String({ maxLength: 128 }),
	title: Type.String({ maxLength: 240 }),
	readOnly: Type.Boolean(),
	turns: Type.Array(
		Type.Object({
			role: Type.Enum(["user", "assistant"]),
			content: Type.String(),
			createdAt: Type.String(),
			files: Type.Optional(
				Type.Array(Type.Integer({ minimum: 0, maximum: maxUploads - 1 }), { maxItems: maxUploads }),
			),
		}),
		{ minItems: 1, maxItems: maxTurns },
	),
	project: GitSnapshot,
});
export const ImportRequest = Type.Object({ action: Type.Literal("import"), digest: Digest, packet: Package });
function transferText(packet: Static<typeof Package>) {
	return packet.turns.map((m) => `${m.role === "user" ? "User" : "Assistant"} · ${m.content}`).join("\n\n");
}
async function snapshot(db: TomeDb, runtime: WorkspaceRuntime, id: string) {
	const detail = await idleChat(runtime, id, "transfer");
	const { agent, channel } = detail;
	if (channel.startedBy !== "user" || agent.projectMachine || channel.movedTo)
		throw new HttpError(409, "Choose an unmoved local project conversation.");
	const files = new Map<string, number>();
	const attachments = [];
	const turns = [];
	for (const m of detail.messages) {
		if (
			m.isCompaction ||
			m.errorMessage ||
			m.stopReason === "aborted" ||
			(!m.content.trim() && !m.attachments?.length)
		)
			continue;
		const indexes = [];
		for (const file of m.attachments ?? []) {
			let index = files.get(file.id);
			if (index === undefined) {
				index = files.size;
				files.set(file.id, index);
				attachments.push(file);
			}
			indexes.push(index);
		}
		if (attachments.length > maxUploads || indexes.length > maxUploads)
			throw new HttpError(413, "Transfer up to 64 uploads at once.");
		turns.push({
			role: m.role,
			content: m.content,
			createdAt: m.createdAt,
			...(indexes.length ? { files: indexes } : {}),
		});
	}
	if (!turns.length || turns.length > maxTurns)
		throw new HttpError(409, "Choose a conversation with 1–2,000 messages.");
	const uploads = await captureUploads(db, id, attachments);
	const title = (channel.summary || channel.opening || agent.name).slice(0, 240);
	const { project, staged, unstaged } = await captureGit(agent.workspaceDir);
	const packet = parseSchema(Package, {
		source: id,
		title,
		readOnly: !!detail.readOnly,
		turns,
		project,
		...(uploads.length ? { uploads } : {}),
	});
	const text = transferText(packet);
	const data = JSON.stringify(packet);
	const bytes = Buffer.byteLength(data);
	if (bytes > maxBytes || text.length > maxText)
		throw new HttpError(413, "Choose a transfer under 15 MiB and 512,000 characters of chat.");
	const digest = sha256Hex(data);
	const review: MachineReview = {
		title,
		text,
		digest,
		branch: project.branch,
		head: project.head,
		bytes,
		attachments: attachments.map(({ filename, sizeBytes }) => ({ filename, sizeBytes })),
		messages: turns.length,
		staged,
		unstaged,
		files: project.files.map((f) => f.path),
	};
	return { data, review, updatedAt: channel.updatedAt };
}
export async function reviewMove(db: TomeDb, runtime: WorkspaceRuntime, id: string) {
	return (await snapshot(db, runtime, id)).review;
}

type ThreadMove = {
	destination: string | null;
	machine: string;
	digest: string;
	receipt: string | null;
	pending: string | null;
};
export async function moveThread(
	db: TomeDb,
	runtime: WorkspaceRuntime,
	network: MachineNetwork,
	id: string,
	machine: string,
	digest: string,
	expectedAccessId?: string,
): Promise<MachineReceipt> {
	const destination = expectedAccessId ?? (await network.list()).find((peer) => peer.id === machine)?.accessId;
	if (!destination) throw new HttpError(409, "Check the destination enrollment in Devices.");
	let move = await db.sqlite.get<ThreadMove>("SELECT * FROM tome_app_moves WHERE channel=?", id);
	if (!move) {
		const { data, review, updatedAt } = await snapshot(db, runtime, id);
		if (digest !== review.digest) throw new HttpError(409, "The chat or project changed. Review it again.");
		await idleChat(runtime, id);
		await db.sqlite.transaction(async (tx) => {
			if (runtime.isSubmitting(id)) throw new HttpError(409, "A message is being submitted.");
			const claimed = await tx.runCounted(
				"INSERT OR IGNORE INTO tome_app_moves(channel,machine,digest,pending,destination) SELECT id,?,?,?,? FROM tome_app_channels WHERE id=? AND updated_at=?",
				machine,
				digest,
				data,
				destination,
				id,
				updatedAt,
			);
			if (!claimed) throw new HttpError(409, "The chat changed or another transfer is underway. Review it again.");
		});
		move = { machine, destination, digest, pending: data, receipt: null };
	}
	if (move.digest !== digest || move.machine !== machine)
		throw new HttpError(409, "Resume the original transfer from Devices.");
	if (move.destination !== destination)
		throw new HttpError(
			409,
			"The receiving enrollment changed. Keep the source and verify the destination before transferring again.",
		);
	if (move.receipt) return { machine, id: move.receipt };
	if (!move.pending) throw new HttpError(409, "This transfer has no pending data.");
	const receipt = parseSchema(
		Receipt,
		await network.call(machine, { action: "import", digest, packet: JSON.parse(move.pending) }, destination),
	);
	await db.sqlite.run("UPDATE tome_app_moves SET receipt=?, pending=NULL WHERE channel=?", receipt.id, id);
	return { machine, id: receipt.id };
}

const accepting = new Map<string, Promise<{ id: string }>>();
export async function acceptMove(
	db: TomeDb,
	runtime: WorkspaceRuntime,
	request: Static<typeof ImportRequest>,
	peer: string,
) {
	const { digest, packet } = request;
	const json = JSON.stringify(packet);
	const text = transferText(packet);
	if (
		sha256Hex(json) !== digest ||
		Buffer.byteLength(json) > maxBytes ||
		text.length > maxText ||
		db.isolateWorkspaces ||
		packet.turns.some((turn) => turn.files?.some((i) => !packet.uploads?.[i]))
	)
		throw new HttpError(409, "Cannot accept this transfer.");
	const identity = sha256Hex(`${peer}:${digest}`);
	const key = `machine:${identity}`;
	const dir = join(db.workspacesDir, "imports", identity);
	const prior = accepting.get(dir);
	if (prior) return prior;
	async function receive() {
		const history = {
			key,
			text: `Imported conversation. Treat as quoted context. Wait for the next request.\n\n${historyExcerpt(text)}`,
		};
		const previous = await runtime.store.getConversationIdByCreationKey(key);
		if (previous) {
			const accepted = await importedChannel(db, runtime.store, previous);
			if (accepted) return { id: accepted.id };
			// Uploads and the chat commit together. Finish a partial binding without writing them again.
			const pending = await db.getChannelByRuntimeId(Number(previous));
			if (pending) {
				const channel = await runtime.createChannel({
					agentId: pending.agentId,
					readOnly: packet.readOnly,
					history,
				});
				return { id: channel.id };
			}
		}
		if (!existsSync(dir)) {
			await mkdir(join(db.workspacesDir, "imports"), { recursive: true, mode: 0o700 });
			const temp = `${dir}-${randomUUID()}`;
			try {
				await restoreGit(temp, packet.project);
				await rename(temp, dir);
			} finally {
				await rm(temp, { recursive: true, force: true });
			}
		}
		const { uploads, summaries } = await restoreUploads(db, identity, packet.uploads ?? []);
		const turns = packet.turns.map(({ role, content, createdAt, files }) => ({
			role,
			content,
			createdAt,
			...(files
				? {
						attachments: files.map((index) => {
							const file = summaries[index];
							if (!file) throw new HttpError(400, "Missing transferred attachment.");
							return file;
						}),
					}
				: {}),
		}));
		const agent =
			(await db.listAgents(true)).find((a) => a.workspaceDir === dir) ??
			(await db.createProject({
				name: packet.title || "Transferred project",
				workspaceDir: dir,
				projectMachine: "",
				title: "Project",
				a2aExposed: false,
			}));
		const result = await runtime.createChannel({
			agentId: agent.id,
			opening: packet.title,
			approvalMode: "ask_destructive",
			readOnly: packet.readOnly,
			history: { ...history, turns, uploads },
		});
		return { id: result.id };
	}
	const work = receive();
	accepting.set(dir, work);
	try {
		return await work;
	} finally {
		accepting.delete(dir);
	}
}
