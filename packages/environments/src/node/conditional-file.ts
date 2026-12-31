import { createHash } from "node:crypto";
import { constants, lstatSync, realpathSync, renameSync, type Stats } from "node:fs";
import { open, realpath, rm } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import type { Context } from "@tome/kit/context";
import { FileError } from "../execution-env.ts";

const digest = /^[a-f0-9]{64}$/;

export function replaceRevision(info: Stats) {
	if (
		process.platform === "win32" ||
		!info.isFile() ||
		info.nlink !== 1 ||
		info.uid !== process.geteuid?.() ||
		!(info.mode & 0o200) ||
		(info.mode & 0o7000) !== 0
	)
		return;
	return createHash("sha256")
		.update(JSON.stringify([info.dev, info.ino, info.size, info.mode, info.gid, info.ctimeMs, info.mtimeMs]))
		.digest("hex");
}

export async function replaceContents(
	cwd: string,
	path: string,
	expected: { revision: string; sha256: string },
	content: string | Uint8Array,
	context: Context,
) {
	if (process.platform === "win32") throw new FileError("not_supported", "Conditional replacement unavailable.", path);
	if (!digest.test(expected?.revision) || !digest.test(expected?.sha256))
		throw new FileError("invalid", "Invalid file revision.", path);
	const name = relative(cwd, path);
	if (!name || isAbsolute(name) || name.split(sep)[0] === "..")
		throw new FileError("invalid", "Expected a file in the working folder.", path);
	const canonical = join(await realpath(cwd), name);
	if ((await realpath(path)) !== canonical) throw new FileError("invalid", "Cannot replace a symbolic link.", path);
	const source = await open(path, constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const info = await source.stat();
		// Another save can replace the directory entry between open and stat.
		if (info.nlink === 0) return false;
		const revision = replaceRevision(info);
		if (!revision) throw new FileError("permission_denied", "Expected a writable, single-link regular file.", path);
		if (revision !== expected.revision) return false;
		const hash = createHash("sha256");
		const chunk = Buffer.allocUnsafe(Math.min(info.size, 65536));
		for (let p = 0; p < info.size; ) {
			context.abortSignal?.throwIfAborted();
			const { bytesRead } = await source.read(chunk, 0, Math.min(chunk.length, info.size - p), p);
			if (!bytesRead) return false;
			hash.update(chunk.subarray(0, bytesRead));
			p += bytesRead;
		}
		if (hash.digest("hex") !== expected.sha256) return false;
		// Use the same sibling name as the standalone worker, even when revision formats differ.
		const key = createHash("sha256").update(basename(path)).update("\0").update(expected.sha256).digest("hex");
		const temp = join(dirname(path), `.tome-save-${key}`);
		const output = await open(temp, "wx", 0o600).catch((error: unknown) => {
			if (error instanceof Error && "code" in error && error.code === "EEXIST") return;
			throw error;
		});
		if (!output) return false;
		let published = false;
		try {
			await output.writeFile(content);
			const staged = await output.stat();
			if (staged.gid !== info.gid) await output.chown(info.uid, info.gid);
			await output.chmod(info.mode & 0o777);
			await output.sync();
			context.abortSignal?.throwIfAborted();
			const current = lstatSync(path, { throwIfNoEntry: false });
			const actual = lstatSync(temp, { throwIfNoEntry: false });
			if (
				!current ||
				replaceRevision(current) !== revision ||
				realpathSync(path) !== canonical ||
				!actual?.isFile() ||
				actual.ino !== staged.ino ||
				actual.dev !== staged.dev ||
				actual.nlink !== 1
			)
				return false;
			renameSync(temp, path);
			published = true;
			return true;
		} finally {
			try {
				await output.close();
			} finally {
				if (!published) await rm(temp, { force: true });
			}
		}
	} finally {
		await source.close();
	}
}
