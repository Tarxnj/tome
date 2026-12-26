import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
export { watchFiles, type FileWatch, type FileWatchOptions } from "./watch.ts";

/** Identify a saved revision by file metadata. Use only after granting access to the path. */
export function fileRevision(file: { ino: bigint; size: bigint; mtimeNs: bigint; ctimeNs: bigint }) {
	return createHash("sha256").update([file.ino, file.size, file.mtimeNs, file.ctimeNs].join(":")).digest("hex");
}

const changed = () => new Error("File changed while reading. Try again.");
/** Read a canonical file from an authorized directory without following links or changing revisions. */
export async function readStableFile(path: string, limitMiB: number, expectedRevision?: string) {
	if (!Number.isSafeInteger(limitMiB) || limitMiB < 0)
		throw new RangeError("Expected a nonnegative file limit in MiB.");
	const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const stat = await file.stat({ bigint: true });

		if (!stat.isFile() || stat.nlink !== 1n || (await realpath(path)) !== path)
			throw new Error("Only a regular file without additional links can be shared.");
		if (stat.size > BigInt(limitMiB) * 1024n * 1024n)
			throw new Error(`File exceeds the ${limitMiB} MB sharing limit.`);
		const revision = fileRevision(stat);
		if (expectedRevision !== undefined && revision !== expectedRevision) throw changed();
		const data = Buffer.alloc(Number(stat.size));
		let offset = 0;
		while (offset < data.length) {
			const { bytesRead } = await file.read(data, offset, data.length - offset, offset);
			if (!bytesRead) throw changed();
			offset += bytesRead;
		}
		// A directory swap can leave the open descriptor unchanged while its path now names another file.
		const current = await lstat(path, { bigint: true });
		if (
			current.dev !== stat.dev ||
			current.ino !== stat.ino ||
			fileRevision(current) !== revision ||
			(await realpath(path)) !== path
		)
			throw changed();
		return data;
	} finally {
		await file.close();
	}
}
