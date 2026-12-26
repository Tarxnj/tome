import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { posix } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@tome/spine/context";
import { getOrThrow, type ExecutionEnv } from "@tome/environments";
import { Type } from "typebox";
import { HttpError, parseSchema, readJsonBody, sendJson } from "@tome/spine/http";
import { remotePath } from "./remote-workspace.js";
import { remoteTransferLimit as limit } from "../contract.js";

const encodedLimit = 4 * Math.ceil(limit / 3);

export async function transferFile(req: IncomingMessage, res: ServerResponse, env: ExecutionEnv, path: string) {
	if (!path || path.split("/").some((part) => !part || part === "." || part === ".." || part === ".git"))
		throw new HttpError(400, "Choose a file in the remote workspace.");
	const file = await remotePath(env, path);
	if (req.method === "GET") {
		const info = getOrThrow(await env.fileInfo(file, ctx));
		if (info.kind !== "file") throw new HttpError(400, "Choose a regular file.");
		const reader = getOrThrow(await env.openBinaryReader(file, { noFollow: true }, ctx));
		try {
			const { size } = getOrThrow(await reader.info(ctx));
			if (size > limit) throw new HttpError(413, "Download files up to 8 MiB.");
			const bytes = getOrThrow(await reader.read(0, size, ctx));
			if (bytes.length !== size) throw new HttpError(409, "The file changed. Retry the download.");
			res.writeHead(200, {
				"content-type": "application/octet-stream",
				"cache-control": "no-store",
				"content-disposition": "attachment",
				"x-content-type-options": "nosniff",
			});
			res.end(bytes);
		} finally {
			await reader.close(ctx);
		}
		return;
	}
	const { dataBase64 } = parseSchema(
		Type.Object({ dataBase64: Type.String({ maxLength: encodedLimit }) }),
		await readJsonBody(req, encodedLimit + 64),
	);
	const bytes = Buffer.from(dataBase64, "base64");
	if (bytes.length > limit || bytes.toString("base64") !== dataBase64)
		throw new HttpError(400, "Upload a valid file up to 8 MiB.");
	await createRemoteFile(env, file, bytes);
	sendJson(res, 201, { path });
}

export async function createRemoteFile(env: ExecutionEnv, file: string, bytes: Buffer) {
	const temp = posix.join(posix.dirname(file), `.upload-${randomUUID()}`);
	try {
		getOrThrow(await env.writeFile(temp, bytes, ctx));
		const publish =
			'const fs = require("node:fs"); try { fs.linkSync(process.argv[1], process.argv[2]) } catch(e) { if (e.code === "EEXIST") process.exit(17); throw e }';
		const { exitCode } = getOrThrow(await env.exec(["node", "-e", publish, temp, file], { timeout: 15 }, ctx));
		if (exitCode === 17) throw new HttpError(409, "A file with this name already exists.");
		if (exitCode !== 0) throw new HttpError(400, "Cannot save a new file in this folder.");
	} finally {
		await env.remove(temp, { force: true }, ctx);
	}
}
