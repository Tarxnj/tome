import { systemErrorCode } from "../../../src/system-error.js";
import { createHash, randomUUID } from "node:crypto";
import {
	fchmodSync,
	fsyncSync,
	renameSync,
	rmSync,
	writeFileSync,
	closeSync,
	constants,
	lstatSync,
	realpathSync,
	readdirSync,
	openSync,
	fstatSync,
	readSync,
} from "node:fs";
import { dirname, basename, extname, join, posix, relative, resolve } from "node:path";
import { transferFile } from "../../execution/server/remote-transfer.js";
import type { WorkspaceRuntime } from "../../../src/workspace-runtime.js";
import { BACKGROUND_CONTEXT as ctx } from "@tome/kit/context";
import { getOrThrow, type ExecutionEnv } from "@tome/environments";
import { remotePath, remotePaths } from "../../execution/server/remote-workspace.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { WorkspaceFileEntry, WorkspaceFilePreview } from "@tome/shared";
import { Type } from "typebox";
import type { ComputerManager } from "./browser-sessions.js";
import type { TomeDb } from "../../../src/storage/database.js";
import { HttpError, parseSchema, readJsonBody, sendJson } from "@tome/kit/http";
import { assertWithinWorkspace } from "../../../src/security.js";
import { STATIC_MIME } from "../../../src/http/web-assets.js";

export async function handleComputerRequest(
	req: IncomingMessage,
	res: ServerResponse,
	url: URL,
	method: string,
	agentId: string,
	sub: string,
	db: TomeDb,
	computer: ComputerManager,
	runtime: WorkspaceRuntime,
): Promise<void> {
	const workspace = ["files", "file", "transfer", "terminal/reset"].includes(sub);
	const channelId = workspace
		? (url.searchParams.get("channelId") ?? (db.isolateWorkspaces ? "" : undefined))
		: undefined;
	const agent = await db.getAgent(agentId, channelId);
	if (!agent) throw new HttpError(404, "Agent not found.");

	const remote = workspace ? await runtime.remoteWorkspace(agent, channelId ?? "") : undefined;
	const page = sub === "files" && method === "GET" ? Number(url.searchParams.get("page") ?? 1) : 1;
	if (!Number.isSafeInteger(page) || page < 1) throw new HttpError(400, "Invalid folder page.");
	if (remote && sub === "transfer" && (method === "GET" || method === "POST")) {
		try {
			if (url.searchParams.get("machine") !== remote.env.id)
				throw new HttpError(409, "Refresh the folder before transferring files.");
			await transferFile(req, res, remote.env, url.searchParams.get("path") ?? "");
		} catch (error) {
			if (error instanceof HttpError) throw error;
			throw new HttpError(400, "Check that the remote path is accessible and contains no symbolic links.");
		}
		return;
	}
	if (remote && method === "GET" && (sub === "files" || sub === "file")) {
		try {
			sendJson(res, 200, await remoteFiles(remote.env, sub, url.searchParams.get("path") ?? "", page));
		} catch (error) {
			throw new HttpError(400, error instanceof Error ? error.message : "Remote file unavailable.");
		}
		return;
	}
	if (method === "GET" && sub === "status") {
		sendJson(res, 200, computer.getStatus(agent.id, agent.workspaceDir));
		return;
	}
	if (method === "GET" && sub === "activity") {
		sendJson(res, 200, computer.getActivity(agent.id));
		return;
	}
	if (method === "POST" && sub === "control") {
		const body = parseSchema(Type.Object({ holder: Type.Enum(["agent", "human"]) }), await readJsonBody(req));
		sendJson(res, 200, computer.setControl(agent.id, agent.workspaceDir, body.holder));
		return;
	}
	if (method === "POST" && sub === "terminal/reset") {
		await computer.resetTerminal(
			agent.id,
			agent.workspaceDir,
			remote?.session ?? (db.isolateWorkspaces ? channelId : undefined),
			remote?.attach,
		);
		sendJson(res, 200, computer.getStatus(agent.id, agent.workspaceDir));
		return;
	}
	if (method === "GET" && sub === "screenshot") {
		const b64 = await computer.captureScreenshotBase64(agent.id, agent.workspaceDir, { asHuman: true });
		sendJson(res, 200, { data: b64, mimeType: "image/jpeg" });
		return;
	}
	if (method === "POST" && sub === "browser/navigate") {
		const body = parseSchema(Type.Object({ url: Type.String({ minLength: 1 }) }), await readJsonBody(req));
		sendJson(res, 200, await computer.navigate(agent.id, agent.workspaceDir, body.url, { asHuman: true }));
		return;
	}
	if (method === "GET" && sub === "files") {
		const relPath = url.searchParams.get("path") || ".";
		const blocked = db.sensitiveInternalPaths();
		const internalScope = { dataDir: db.dataDir, workspacesDir: db.workspacesDir };
		let dirPath: string;
		try {
			dirPath = assertWithinWorkspace(agent.workspaceDir, relPath, blocked, internalScope);
		} catch (error) {
			throw new HttpError(400, error instanceof Error ? error.message : "Invalid path.");
		}
		let dirStat: ReturnType<typeof lstatSync>;
		try {
			dirStat = lstatSync(dirPath);
		} catch {
			throw new HttpError(404, "Directory not found.");
		}
		if (!dirStat.isDirectory() || dirStat.isSymbolicLink()) {
			throw new HttpError(400, "Path is not a workspace directory.");
		}
		const rootCanonical = realpathSync(resolve(agent.workspaceDir));
		const entries: WorkspaceFileEntry[] = [];
		for (const item of readdirSync(dirPath, { withFileTypes: true })) {
			if (item.name === ".git" || item.isSymbolicLink()) continue;
			const full = join(dirPath, item.name);
			let canonical: string;
			try {
				canonical = assertWithinWorkspace(agent.workspaceDir, full, blocked, internalScope);
			} catch {
				continue;
			}
			const st = lstatSync(canonical, { throwIfNoEntry: false });
			if (!st || st.isSymbolicLink()) continue;
			entries.push({
				name: item.name,
				path: relative(rootCanonical, canonical).replace(/\\/g, "/"),
				kind: st.isDirectory() ? "directory" : "file",
				sizeBytes: st.isFile() ? st.size : 0,
				updatedAt: st.mtime.toISOString(),
			});
		}
		sendJson(res, 200, listing(relative(rootCanonical, dirPath).replace(/\\/g, "/"), entries, page));
		return;
	}
	if ((method === "GET" || method === "PATCH") && sub === "file") {
		if (remote) throw new HttpError(403, "Remote files are read-only here.");
		const edit =
			method === "PATCH"
				? parseSchema(
						Type.Object({ version: Type.String({ pattern: "^[0-9a-f]{64}$" }), content: Type.String() }),
						await readJsonBody(req, maxPreview * 6 + 256),
					)
				: null;
		if (edit && (await runtime.listChannels({ agentId })).some((c) => c.busy || c.waitingApproval))
			throw new HttpError(409, "Finish active work before editing files.");
		const relPath = url.searchParams.get("path") || "";
		if (!relPath) throw new HttpError(400, "File path is required.");
		const blocked = db.sensitiveInternalPaths();
		const internalScope = { dataDir: db.dataDir, workspacesDir: db.workspacesDir };
		let filePath: string;
		try {
			filePath = assertWithinWorkspace(agent.workspaceDir, relPath, blocked, internalScope);
		} catch (error) {
			throw new HttpError(400, error instanceof Error ? error.message : "Invalid path.");
		}
		let fd: number;
		try {
			fd = openSync(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
		} catch (error) {
			const code = systemErrorCode(error);
			if (code === "ENOENT") throw new HttpError(404, "File not found.");
			throw new HttpError(400, "Only regular workspace files can be previewed.");
		}
		let st: ReturnType<typeof fstatSync>;
		let buf: Buffer;
		try {
			st = fstatSync(fd);
			if (!st.isFile()) {
				throw new HttpError(400, "Only regular workspace files can be previewed.");
			}
			const toRead = Math.min(st.size, maxPreview);
			buf = Buffer.allocUnsafe(toRead);
			let offset = 0;
			while (offset < toRead) {
				const n = readSync(fd, buf, offset, toRead - offset, offset);
				if (n <= 0) break;
				offset += n;
			}
			if (offset < toRead) buf = buf.subarray(0, offset);
		} finally {
			closeSync(fd);
		}
		const path = relative(realpathSync(resolve(agent.workspaceDir)), filePath).replace(/\\/g, "/");
		const result = preview(path, st.size, buf);
		if (
			path === relPath &&
			!path.split("/").includes(".git") &&
			st.nlink === 1 &&
			!agent.paused &&
			!agent.hidden &&
			!result.truncated &&
			!result.isBinary
		) {
			result.version = createHash("sha256").update(filePath).update("\0").update(buf).digest("hex");
		}
		if (edit) {
			if (
				!result.version ||
				edit.content.includes("\0") ||
				Buffer.from(edit.content).toString("utf8") !== edit.content
			)
				throw new HttpError(400, "Edit a complete local UTF-8 text file.");
			if (edit.version !== result.version)
				throw new HttpError(409, "The file changed. Copy your edits and refresh the file.");
			if (Buffer.byteLength(edit.content) > maxPreview) throw new HttpError(413, "Save a file up to 256 KiB.");
			const temp = join(dirname(filePath), `.tome-${randomUUID()}`);
			const out = openSync(temp, "wx", 0o600);
			try {
				try {
					writeFileSync(out, edit.content);
					fchmodSync(out, st.mode & 0o777);
					fsyncSync(out);
				} finally {
					closeSync(out);
				}
				const current = lstatSync(filePath, { throwIfNoEntry: false });
				if (
					!current?.isFile() ||
					current.nlink !== 1 ||
					current.dev !== st.dev ||
					current.ino !== st.ino ||
					current.size !== st.size ||
					current.ctimeMs !== st.ctimeMs
				)
					throw new HttpError(409, "The file changed while saving.");
				renameSync(temp, filePath);
			} catch (error) {
				rmSync(temp, { force: true });
				throw error;
			}
			sendJson(res, 200, { path });
		} else sendJson(res, 200, result);
		return;
	}
	throw new HttpError(404, `Unknown API route: ${method} ${url.pathname}`);
}

const maxPreview = 256 * 1024;
const filesPerPage = 300;
function listing(path: string, entries: WorkspaceFileEntry[], requestedPage: number) {
	entries.sort(
		(a, b) =>
			Number(b.kind === "directory") - Number(a.kind === "directory") ||
			a.name.localeCompare(b.name) ||
			Number(a.name > b.name) - Number(a.name < b.name),
	);
	if (entries.length <= filesPerPage && requestedPage === 1) return { path, entries };
	const pages = Math.max(1, Math.ceil(entries.length / filesPerPage));
	const page = Math.min(requestedPage, pages);
	const start = (page - 1) * filesPerPage;
	return { path, entries: entries.slice(start, start + filesPerPage), page, pages };
}
function previewText(buf: Buffer, truncated: boolean) {
	if (buf.includes(0)) return null;
	try {
		return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(buf, { stream: truncated });
	} catch {
		return null;
	}
}
function preview(path: string, sizeBytes: number, buf: Buffer): WorkspaceFilePreview {
	const truncated = sizeBytes > buf.length;
	const content = previewText(buf, truncated);
	return {
		path,
		name: basename(path),
		sizeBytes,
		mimeType: STATIC_MIME[extname(path).toLowerCase()] ?? "text/plain; charset=utf-8",
		isBinary: content === null,
		truncated: content !== null && truncated,
		content,
	};
}
async function remoteFiles(env: ExecutionEnv, sub: "files" | "file", path: string, page: number) {
	const file = await remotePath(env, path);
	const paths = remotePaths(env.cwd);
	const name = paths.relative(env.cwd, file).split(paths.sep).join("/");
	if (sub === "files") {
		const entries: WorkspaceFileEntry[] = [];
		for (const entry of getOrThrow(await env.listDir(file, ctx))) {
			if (entry.kind === "symlink" || entry.name === ".git") continue;
			entries.push({
				name: entry.name,
				path: posix.join(name, entry.name),
				kind: entry.kind,
				sizeBytes: entry.kind === "file" ? entry.size : 0,
				updatedAt: new Date(entry.mtimeMs).toISOString(),
			});
		}
		return { ...listing(name, entries, page), machine: env.id };
	}
	const reader = getOrThrow(await env.openBinaryReader(file, { noFollow: true }, ctx));
	try {
		const { size } = getOrThrow(await reader.info(ctx));
		const bytes = getOrThrow(await reader.read(0, Math.min(size, maxPreview), ctx));
		return preview(name, size, Buffer.from(bytes));
	} finally {
		await reader.close(ctx);
	}
}
