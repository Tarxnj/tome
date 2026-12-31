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
import type { HostRequest } from "../../../src/extensions/app-registry.js";
import { requireMachineAccess } from "../../execution/server/machine-work.js";
import type { WorkspaceFileEntry, WorkspaceFilePreview } from "@tome/shared";
import { Type } from "typebox";
import type { ComputerManager } from "./browser-sessions.js";
import type { TomeDb } from "../../../src/storage/database.js";
import { HttpError, parseSchema, readJsonBody, sendJson } from "@tome/kit/http";
import { assertWithinWorkspace } from "../../../src/security.js";
import { STATIC_MIME } from "../../../src/http/web-assets.js";

export async function handleComputerRequest(
	request: HostRequest,
	agentId: string,
	sub: string,
	db: TomeDb,
	computer: ComputerManager,
	runtime: WorkspaceRuntime,
): Promise<void> {
	const { req, res, url, method } = request;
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
			const check = () =>
				requireMachineAccess(db, agent.id, remote.env.id.slice(4), method === "GET" ? "read" : "upload", request);
			await check();
			await transferFile(req, res, remote.env, url.searchParams.get("path") ?? "", check);
		} catch (error) {
			if (error instanceof HttpError) throw error;
			throw new HttpError(400, "Check that the remote path is accessible and contains no symbolic links.");
		}
		return;
	}
	if (remote && method === "GET" && sub === "files") {
		const check = () => requireMachineAccess(db, agent.id, remote.env.id.slice(4), "read", request);
		await check();
		try {
			const result = await remoteListing(remote.env, url.searchParams.get("path") ?? "", page);
			const access = await check();
			sendJson(res, 200, { ...result, upload: access.upload });
		} catch (error) {
			if (error instanceof HttpError) throw error;
			throw new HttpError(400, "Choose a readable folder inside the remote workspace without symbolic links.");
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
		if (remote) await requireMachineAccess(db, agent.id, remote.env.id.slice(4), "terminal", request);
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
		const operation = method === "PATCH" ? "write" : "read";
		if (remote) await requireMachineAccess(db, agent.id, remote.env.id.slice(4), operation, request);
		const edit =
			method === "PATCH"
				? parseSchema(
						Type.Object({ version: Type.String({ pattern: "^[0-9a-f]{64}$" }), content: Type.String() }),
						await readJsonBody(req, maxPreview * 6 + 256),
					)
				: null;
		if (edit) {
			if (edit.content.includes("\0") || Buffer.from(edit.content).toString("utf8") !== edit.content)
				throw new HttpError(400, "Edit a complete UTF-8 text file.");
			if (Buffer.byteLength(edit.content) > maxPreview) throw new HttpError(413, "Save a file up to 256 KiB.");
		}
		if (edit && (await runtime.listChannels({ agentId })).some((c) => c.busy || c.waitingApproval))
			throw new HttpError(409, "Finish active work before editing files.");
		const relPath = url.searchParams.get("path") || "";
		if (!relPath) throw new HttpError(400, "File path is required.");
		if (remote) {
			const { env, session } = remote;
			const snapshot = await readRemoteFile(env, relPath).catch(() => {
				throw new HttpError(400, "Choose a regular file in the remote workspace.");
			});
			const { file, result, revision, bytes } = snapshot;
			const current = edit ? await db.getAgent(agent.id, channelId) : agent;
			if (!current || (edit && (await runtime.remoteWorkspace(current, channelId ?? ""))?.session !== session))
				throw new HttpError(409, "The workspace changed. Copy your edits and refresh the file.");
			const access = await requireMachineAccess(db, agent.id, env.id.slice(4), operation, request);
			if (access.write && env.replaceFile && revision && !current.paused && !current.hidden)
				result.version = createHash("sha256")
					.update(JSON.stringify([session, agent.id, file, revision]))
					.update(bytes)
					.digest("hex");
			if (!edit) {
				sendJson(res, 200, result);
				return;
			}
			if (!result.version || !env.replaceFile || !revision)
				throw new HttpError(403, "This remote file is read-only.");
			if (edit.version !== result.version) throw changedFile();
			const saved = await env.replaceFile(
				file,
				{ revision, sha256: createHash("sha256").update(bytes).digest("hex") },
				edit.content,
				ctx,
			);
			if (!saved.ok) {
				if (saved.error.code === "permission_denied" || saved.error.code === "not_supported")
					throw new HttpError(403, "This remote file is read-only.");
				if (saved.error.code === "not_found" || saved.error.code === "invalid") throw changedFile();
				throw new HttpError(502, "Could not confirm the remote save. Check the file before retrying.");
			}
			if (!saved.value) throw changedFile();
			sendJson(res, 200, { path: result.path });
			return;
		}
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
			if (!result.version) throw new HttpError(400, "Edit a complete local UTF-8 text file.");
			if (edit.version !== result.version) throw changedFile();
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
function changedFile() {
	return new HttpError(409, "The file changed. Copy your edits and refresh the file.");
}

function relativeName(env: ExecutionEnv, file: string) {
	const paths = remotePaths(env.cwd);
	return paths.relative(env.cwd, file).split(paths.sep).join("/");
}

async function remoteListing(env: ExecutionEnv, path: string, page: number) {
	const file = await remotePath(env, path);
	const name = relativeName(env, file);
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

async function readRemoteFile(env: ExecutionEnv, path: string) {
	const file = await remotePath(env, path);
	const name = relativeName(env, file);
	const reader = getOrThrow(await env.openBinaryReader(file, { noFollow: true }, ctx));
	try {
		const { size, replaceRevision } = getOrThrow(await reader.info(ctx));
		const bytes = getOrThrow(await reader.read(0, Math.min(size, maxPreview), ctx));
		const result = preview(name, size, Buffer.from(bytes));
		result.machine = env.id;
		const editable =
			name === path &&
			!name.includes("\\") &&
			!name.split("/").some((part) => part.toLowerCase() === ".git") &&
			!result.truncated &&
			!result.isBinary &&
			bytes.length === size;
		return { file, result, bytes, revision: editable ? replaceRevision : undefined };
	} finally {
		await reader.close(ctx);
	}
}
