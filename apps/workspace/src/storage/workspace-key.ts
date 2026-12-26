import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
	chmodSync,
	closeSync,
	fsyncSync,
	openSync,
	lstatSync,
	readFileSync,
	realpathSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { systemKeychain } from "./system-keychain.js";

const prefix = "tome-keychain-v1:";
const unavailable =
	"Cannot unlock the system keychain. Unlock it or run tome keychain recover with the original recovery key.";
const updating = new Set<string>();

function readRecord(path: string) {
	const info = lstatSync(path);
	if (!info.isFile() || info.nlink !== 1 || info.size > 128)
		throw new Error(`Expected a private regular master key at ${path}`);
	return readFileSync(path, "utf8").trim();
}

function decode(record: string) {
	const key = Buffer.from(record, "base64");
	if (key.length !== 32 || key.toString("base64") !== record)
		throw new Error("Invalid master key length or encoding.");
	return key;
}

// Recovery media is untrusted. Only a host opening its own workspace can resolve a keychain entry.
export function readMasterKey(path: string) {
	return decode(readRecord(path));
}

export function keyFingerprint(key: Buffer) {
	return prefix + createHash("sha256").update(key).digest("hex");
}
function entry(root: string, marker: string) {
	if (!/^tome-keychain-v1:[0-9a-f]{64}$/.test(marker)) throw new Error("Invalid keychain reference.");
	const account = createHash("sha256").update(realpathSync.native(root)).update("\0").update(marker).digest("hex");
	return systemKeychain(account);
}

function verifyKey(value: string | null, marker: string) {
	if (!value) throw new Error(unavailable);
	const key = decode(value);
	if (keyFingerprint(key) !== marker) throw new Error("This key does not match the workspace.");
	return key;
}

export function readWorkspaceKey(root: string) {
	const record = readRecord(join(root, "master.key"));
	if (!record.startsWith(prefix)) return decode(record);
	try {
		return verifyKey(entry(root, record).read(), record);
	} catch (cause) {
		throw new Error(unavailable, { cause });
	}
}

export function openWorkspaceKey(root: string, create = true) {
	const path = join(root, "master.key");
	const info = lstatSync(path, { throwIfNoEntry: false });
	if (!info) {
		if (!create)
			throw new Error(
				"The workspace is missing master.key. Restore the original key file or keychain reference before starting tome.",
			);
		const key = randomBytes(32);
		writeKeyFile(path, key);
		return key;
	}
	const key = readWorkspaceKey(root);
	if ((info.mode & 0o077) !== 0) chmodSync(path, 0o600);
	return key;
}

export function writeKeyFile(path: string, key: Buffer) {
	writeFileSync(path, `${key.toString("base64")}\n`, { flag: "wx", mode: 0o600, flush: true });
}

export function keyStorage(root: string) {
	return readRecord(join(root, "master.key")).startsWith(prefix) ? "keychain" : "file";
}

function flushDirectory(root: string) {
	if (process.platform === "win32") return;
	const fd = openSync(root, "r");
	try {
		fsyncSync(fd);
	} finally {
		closeSync(fd);
	}
}

function replaceRecord(root: string, expected: string, next: string) {
	const target = join(root, "master.key");
	const temp = `${target}.${randomUUID()}`;
	writeFileSync(temp, `${next}\n`, { flag: "wx", mode: 0o600, flush: true });
	try {
		if (expected !== readRecord(target)) throw new Error("The workspace key changed. Check it and try again.");
		renameSync(temp, target);
	} catch (error) {
		rmSync(temp, { force: true });
		throw error;
	}
}

export function recoverKeyFile(root: string, file: string) {
	const marker = readRecord(join(root, "master.key"));
	if (!marker.startsWith(prefix)) throw new Error("This workspace already uses a key file.");
	const record = readRecord(file);
	verifyKey(record, marker);
	replaceRecord(root, marker, record);
	flushDirectory(root);
}

/** Resolve the account while the directory exists. Only forget it after the erase succeeds. */
export async function prepareKeychainErase(root: string) {
	const marker = readRecord(join(root, "master.key"));
	if (!marker.startsWith(prefix)) return;
	const item = entry(root, marker);
	verifyKey(await item.get(), marker);
	return async () => {
		try {
			await item.remove();
		} catch {
			throw new Error("The data was erased. Remove the remaining tome.workspace entry from your system keychain.");
		}
	};
}

export async function setKeyStorage(root: string, to: "file" | "keychain") {
	if (updating.has(root)) throw new Error("A key change is in progress.");
	updating.add(root);
	try {
		const record = readRecord(join(root, "master.key"));
		if (record.startsWith(prefix)) {
			if (to === "keychain") return;
			const item = entry(root, record);
			const key = verifyKey(await item.get(), record);
			replaceRecord(root, record, key.toString("base64"));
			flushDirectory(root);
			try {
				await item.remove();
			} catch (cause) {
				const stillStored = await item.get();
				if (stillStored === null) return;
				verifyKey(stillStored, record);
				replaceRecord(root, key.toString("base64"), record);
				flushDirectory(root);
				throw cause;
			}
		} else if (to === "keychain") {
			const marker = keyFingerprint(decode(record));
			const item = entry(root, marker);
			const existing = await item.get();
			if (existing === null) await item.put(record);
			try {
				verifyKey(await item.get(), marker);
				replaceRecord(root, record, marker);
			} catch (error) {
				if (existing === null) await item.remove();
				throw error;
			}
			flushDirectory(root);
		}
	} catch (cause) {
		throw new Error("Could not change key storage. Check that the system keychain is installed and unlocked.", {
			cause,
		});
	} finally {
		updating.delete(root);
	}
}
