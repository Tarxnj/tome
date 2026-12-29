import { publishFile } from "./file-operations.ts";
import { constants } from "node:fs";
import { lstat, link, open, readdir, realpath, unlink } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import type { ReplicaObjectStore } from "@tome/kit/backup/node";
import { isRecord } from "@tome/kit/json";

const maximum = 32 * 1024 * 1024;
const valid = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,199}$/;
function objectName(value: unknown) {
	if (typeof value !== "string" || !valid.test(value)) throw new Error("Invalid backup object.");
	return value;
}

type BackupRequest =
	["list"] | ["read", string, number] | ["create", string, Uint8Array] | ["copy", string, string] | ["remove", string];

function checkedRequest([op, name, arg]: unknown[]): BackupRequest {
	switch (op) {
		case "list":
			return [op];
		case "read":
			if (typeof arg !== "number" || !Number.isSafeInteger(arg) || arg < 0 || arg > maximum)
				throw new Error("Invalid backup size limit.");
			return [op, objectName(name), arg];
		case "create":
			if (!(arg instanceof Uint8Array) || arg.length > maximum) throw new Error("Invalid backup contents.");
			return [op, objectName(name), arg];
		case "copy":
			return [op, objectName(name), objectName(arg)];
		case "remove":
			return [op, objectName(name)];
		default:
			throw new Error("Unknown backup operation.");
	}
}

async function regular(root: string, name: string) {
	const path = join(root, name);
	if (!(await lstat(path)).isFile()) throw new Error("Expected a regular backup object.");
	return path;
}

async function sync(root: string) {
	if (process.platform === "win32") return;
	const directory = await open(root, "r");
	try {
		await directory.sync();
	} finally {
		await directory.close();
	}
}

/** The worker handles opaque files. Only the client can read a revision. */
export async function backupOperation(root: string, args: unknown[], signal: AbortSignal) {
	signal.throwIfAborted();
	const [op, name, arg] = checkedRequest(args);
	if (!isAbsolute(root) || (await realpath(root)) !== root || !(await lstat(root)).isDirectory())
		throw new Error("Choose an existing, canonical private folder for remote backups.");
	if (op === "list") return (await readdir(root)).filter((name) => valid.test(name));
	try {
		if (op === "read") {
			const handle = await open(
				await regular(root, name),
				constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
			);
			try {
				const info = await handle.stat();
				if (!info.isFile() || info.size > arg) throw new Error("Backup object exceeds its size limit.");
				const data = Buffer.alloc(info.size);
				let offset = 0;
				while (offset < data.length) {
					signal.throwIfAborted();
					const { bytesRead } = await handle.read(data, offset, data.length - offset, offset);
					if (!bytesRead) throw new Error("The backup object changed.");
					offset += bytesRead;
				}
				if ((await handle.stat()).size !== data.length) throw new Error("The backup object changed.");
				return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
			} finally {
				await handle.close();
			}
		}
		if (op === "create") {
			if (!(await publishFile(join(root, name), arg, signal))) return false;
		} else if (op === "copy") await link(await regular(root, name), join(root, arg));
		else await unlink(await regular(root, name));
		await sync(root);
		return true;
	} catch (error) {
		if (isRecord(error) && error.code === "ENOENT") {
			if (op === "read") return null;
			if (op === "remove") return true;
		}
		if (isRecord(error) && error.code === "EEXIST" && (op === "create" || op === "copy")) return false;
		throw error;
	}
}

type Exchange = (args: unknown[], signal: AbortSignal) => Promise<unknown>;

export function sshReplicaStore(exchange: Exchange): ReplicaObjectStore {
	async function call(args: BackupRequest, signal?: AbortSignal) {
		const deadline = AbortSignal.timeout(120_000);
		const response = await exchange(checkedRequest(args), signal ? AbortSignal.any([signal, deadline]) : deadline);
		if (!isRecord(response) || response.ok !== true) {
			if (isRecord(response) && isRecord(response.error) && typeof response.error.message === "string")
				throw new Error(response.error.message);
			throw new Error("Unexpected backup response.");
		}
		return response.value;
	}
	async function publish(args: BackupRequest, signal?: AbortSignal) {
		const result = await call(args, signal);
		if (typeof result !== "boolean") throw new Error("Invalid remote backup write response.");
		return result;
	}
	return {
		async list(signal) {
			const result = await call(["list"], signal);
			if (!Array.isArray(result) || !result.every((x: unknown) => typeof x === "string" && valid.test(x)))
				throw new Error("Invalid remote listing.");
			return result;
		},
		async read(name, max, signal) {
			const body = await call(["read", name, max], signal);
			if (body === null) return;
			if (!(body instanceof Uint8Array) || body.byteLength > max) throw new Error("Invalid remote backup object.");
			return body;
		},
		create: (name, data, signal) => publish(["create", name, data], signal),
		copy: (from, to, signal) => publish(["copy", from, to], signal),
		async remove(name, signal) {
			if ((await call(["remove", name], signal)) !== true)
				throw new Error("Invalid remote backup removal response.");
		},
	};
}
