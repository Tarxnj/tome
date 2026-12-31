import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { conversationId, UserEntry } from "@tome/agent";
import { expect, it, vi } from "vitest";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { startServer } from "../../../test/host/fixtures/test-server.js";
import { parseSchema } from "@tome/kit/http";
import { AgentContextState } from "../../../src/agent-context.js";
import { sha256Hex } from "../../../src/security.js";
import { messageText } from "../../chat/server/transcript.js";
import { ImportRequest, moveThread, reviewMove, acceptMove } from "../server/thread-transfer.js";

async function project() {
	const {
		server: { runtime, db },
	} = await startServer();
	const chat = await runtime.createChannel({ agentId: "agent-tome" });
	const cwd = expectPresent(await db.getAgent(chat.agentId)).workspaceDir;
	const git = (...args: string[]) => execFileSync("git", args, { cwd });
	git("init", "-q", "-b", "main");
	git("-c", "user.name=Local", "-c", "user.email=local@example.test", "commit", "-qm", "initial", "--allow-empty");
	await writeFile(join(cwd, "index.html"), "test");
	const append = async (text: string) =>
		runtime.store.appendEntries(conversationId(chat.runtimeConversationId), [
			{ kind: UserEntry.kind, timestamp: Date.now(), data: { displayText: text } },
		]);
	await append("Review the home page");
	const network = {
		list: async () => [],
		call: vi.fn(async (_name: string, _input: unknown) => ({ id: "remote" })),
		caller: () => undefined,
		authorizes: () => false,
	};
	const review = () => reviewMove(db, runtime, chat.id);
	const transfer = (digest: string) => moveThread(db, runtime, network, chat.id, "mini", digest, "enrollment");
	return { review, transfer, append, runtime, db, chat, network, cwd, git };
}

it.each(["assume-unchanged", "skip-worktree"])(
	"keeps the source editable when --%s hides a change after review",
	async (flag) => {
		const { review, transfer, db, chat, network, cwd, git } = await project();
		git("add", "index.html");
		const { digest } = await review();
		git("update-index", `--${flag}`, "index.html");
		await writeFile(join(cwd, "index.html"), "local changes");
		await expect(transfer(digest)).rejects.toMatchObject({ status: 409 });
		expect(network.call).not.toHaveBeenCalled();
		expect((await db.getChannel(chat.id))?.movedTo).toBeUndefined();
		git("update-index", `--no-${flag}`, "index.html");
		expect((await review()).digest).not.toBe(digest);
	},
);

it("keeps a provisional transfer private until the final idle check succeeds", async () => {
	const { review, transfer, runtime, db, chat, network } = await project();
	const { digest, files } = await review();
	expect(files).toContain("index.html");
	const detail = expectPresent(await runtime.getChannelDetail(chat.id, "transfer"));
	const observed: string[] = [];
	const check = vi
		.spyOn(runtime, "getChannelDetail")
		.mockResolvedValueOnce(detail)
		.mockImplementationOnce(async () => {
			const pending = await db.sqlite.get<{ digest: string }>(
				"SELECT digest FROM tome_app_moves WHERE channel=? AND pending IS NOT NULL",
				chat.id,
			);
			if (pending) observed.push((await transfer(pending.digest)).id);
			return { ...detail, channel: { ...detail.channel, busy: true } };
		});
	try {
		await expect(transfer(digest)).rejects.toThrow("Wait for the conversation");
	} finally {
		check.mockRestore();
	}
	expect(observed).toEqual([]);
	expect(network.call).not.toHaveBeenCalled();
	expect((await db.getChannel(chat.id))?.movedTo).toBeUndefined();
	expect(await transfer(digest)).toMatchObject({ id: "remote" });
	await expect(review()).rejects.toThrow("unmoved");
});

it("refuses a submission or a concurrent change without saving a retry packet", async () => {
	const { review, transfer, runtime, db, chat, network } = await project();
	const { digest } = await review();
	const busy = vi.spyOn(runtime, "isSubmitting").mockReturnValueOnce(true);
	try {
		await expect(transfer(digest)).rejects.toThrow("being submitted");
	} finally {
		busy.mockRestore();
	}
	const detail = expectPresent(await runtime.getChannelDetail(chat.id, "transfer"));
	const check = vi
		.spyOn(runtime, "getChannelDetail")
		.mockResolvedValueOnce(detail)
		.mockImplementationOnce(async () => {
			await db.updateChannel(chat.id, { summary: "renamed" });
			return detail;
		});
	try {
		await expect(transfer(digest)).rejects.toThrow("chat changed");
	} finally {
		check.mockRestore();
	}
	expect(network.call).not.toHaveBeenCalled();
	expect((await db.getChannel(chat.id))?.movedTo).toBeUndefined();
});

it("rejects altered and incomplete packets before restoring a project", async () => {
	const { review, transfer, runtime, db, network } = await project();
	await transfer((await review()).digest);
	const packet = parseSchema(ImportRequest, network.call.mock.calls[0]?.[1]);
	const turn = expectPresent(packet.packet.turns[0]);
	turn.files = [0];
	await expect(acceptMove(db, runtime, packet, "sender")).rejects.toThrow("Cannot accept");
	packet.digest = sha256Hex(JSON.stringify(packet.packet));
	await expect(acceptMove(db, runtime, packet, "sender")).rejects.toThrow("Cannot accept");
});
it("skips blank turns and enforces the conversation length before sending", async () => {
	const { review, append } = await project();
	await append(" ");
	expect((await review()).text).toBe("User · Review the home page");
	await append("x".repeat(512000));
	await expect(review()).rejects.toMatchObject({ status: 413 });
});

it("preserves a complete leading character in the model excerpt of a moved chat", async () => {
	const { review, transfer, append, network } = await project();
	const tail = `📘${"z".repeat(63_998)}`;
	await append(`Start ${tail}`);
	await transfer((await review()).digest);
	const packet = parseSchema(ImportRequest, network.call.mock.calls[0]?.[1]);
	const {
		server: { db, runtime },
	} = await startServer();
	const { id } = await acceptMove(db, runtime, packet, "sender");
	const chat = expectPresent(await db.getChannel(id));
	const page = await runtime.store.scanEntries({ conversationId: conversationId(chat.runtimeConversationId) }, 10);
	const prompt = messageText(page.items.find((entry) => entry.kind === "workspace.user")?.model?.[0]);
	expect(prompt.endsWith(`[Earlier messages omitted]\n${tail}`)).toBe(true);
});

it("refuses oversized upload lists before reading any of the files", async () => {
	const { review, chat, db, runtime } = await project();
	const item = await db.createAttachment({
		channelId: chat.id,
		filename: "file.txt",
		diskPath: join(db.attachmentsDir, "missing"),
		origin: "upload",
		modality: "document",
		mimeType: "text/plain",
		sizeBytes: 0,
	});
	const detail = expectPresent(await runtime.getChannelDetail(chat.id, "transfer"));
	const first = expectPresent(detail.messages[0]);
	const check = vi.spyOn(runtime, "getChannelDetail").mockResolvedValueOnce({
		...detail,
		messages: [{ ...first, attachments: Array.from({ length: 65 }, () => item) }],
	});
	try {
		await expect(review()).rejects.toThrow("64 uploads");
	} finally {
		check.mockRestore();
	}
});

it("does not attribute an old transfer receipt to a replacement enrollment", async () => {
	const { review, transfer, runtime, db, network, chat } = await project();
	const { digest } = await review();
	await transfer(digest);
	await expect(moveThread(db, runtime, network, chat.id, "mini", digest, "new-enrollment")).rejects.toMatchObject({
		status: 409,
	});
	expect(await transfer(digest)).toEqual({ machine: "mini", id: "remote" });
	expect(network.call).toHaveBeenCalledTimes(1);
});

it("recovers a read-only transfer without replacing local files or reopening a deleted chat", async () => {
	const { review, transfer, network } = await project();
	await transfer((await review()).digest);
	const request = parseSchema(ImportRequest, network.call.mock.calls[0]?.[1]);
	request.packet.readOnly = true;
	request.packet.uploads = [
		{
			filename: "draft.txt",
			mimeType: "text/plain",
			createdAt: new Date().toISOString(),
			data: Buffer.from("Initial").toString("base64"),
		},
	];
	expectPresent(request.packet.turns[0]).files = [0];
	request.digest = sha256Hex(JSON.stringify(request.packet));
	const {
		server: { db, runtime },
	} = await startServer();
	const receive = () => acceptMove(db, runtime, request, "sender");
	const put = runtime.store.putState.bind(runtime.store);
	const interrupt = vi.spyOn(runtime.store, "putState").mockImplementation(async (...args) => {
		if (args[1] === AgentContextState.namespace) throw new Error("Interrupted");
		return put(...args);
	});
	try {
		await expect(receive()).rejects.toThrow("Interrupted");
	} finally {
		interrupt.mockRestore();
	}
	const interrupted = expectPresent((await runtime.listChannels())[0]);
	expect((await runtime.getChannelDetail(interrupted.id))?.readOnly).toBe(true);
	const item = expectPresent((await db.listChatFiles("draft.txt", "upload"))[0]);
	const path = expectPresent(await db.getAttachment(item.id)).diskPath;
	await writeFile(path, "Local change");
	const receipt = await receive();
	expect(receipt.id).toBe(interrupted.id);
	expect(await runtime.listChannels()).toHaveLength(1);
	expect((await runtime.getChannelDetail(receipt.id))?.readOnly).toBe(true);
	expect(await readFile(path, "utf8")).toBe("Local change");
	expect(await receive()).toEqual(receipt);
	expect(await readFile(path, "utf8")).toBe("Local change");
	await runtime.deleteChannel(receipt.id);
	await expect(receive()).rejects.toMatchObject({ status: 410 });
	expect(await runtime.listChannels()).toEqual([]);
});
