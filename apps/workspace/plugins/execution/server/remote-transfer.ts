import type { IncomingMessage, ServerResponse } from "node:http";
import { BACKGROUND_CONTEXT as ctx } from "@tome/kit/context";
import { getOrThrow, type ExecutionEnv } from "@tome/environments";
import { Type } from "typebox";
import { HttpError, parseSchema, readJsonBody, sendJson } from "@tome/kit/http";
import { remotePath } from "./remote-workspace.js";
import { remoteTransferLimit as limit } from "../contract.js";

const encodedLimit = 4 * Math.ceil(limit / 3);

export async function transferFile(
	req: IncomingMessage,
	res: ServerResponse,
	env: ExecutionEnv,
	path: string,
	authorize: () => Promise<unknown>,
) {
	if (
		!path ||
		path.includes("\\") ||
		path.split("/").some((part) => !part || part === "." || part === ".." || part.toLowerCase() === ".git")
	)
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
			await authorize();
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
	await authorize();
	await createRemoteFile(env, file, bytes);
	sendJson(res, 201, { path });
}

export async function createRemoteFile(env: ExecutionEnv, file: string, bytes: Buffer) {
	if (!env.createFile) throw new HttpError(400, "The remote worker cannot create files.");
	if (!getOrThrow(await env.createFile(file, bytes, ctx)))
		throw new HttpError(409, "A file with this name already exists.");
}
