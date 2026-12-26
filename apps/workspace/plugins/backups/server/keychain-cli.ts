import { join } from "node:path";
import { realpathSync } from "node:fs";
import { acquireServerLock } from "../../../src/host-lock.js";
import { isPathInside } from "../../../src/security.js";
import {
	keyStorage,
	readWorkspaceKey,
	recoverKeyFile,
	setKeyStorage,
	writeKeyFile,
} from "../../../src/storage/workspace-key.js";

export async function keychainCommand(path: string, args: string[]) {
	const [action, file] = args;
	const usage = "Use tome keychain status, enable, disable, export <directory> or recover <key-file>.";
	const transfer = action === "export" || action === "recover";
	if (
		args.length !== (transfer ? 2 : 1) ||
		!action ||
		!["status", "enable", "disable", "export", "recover"].includes(action)
	)
		throw new Error(usage);
	const root = realpathSync.native(path);
	const lock = acquireServerLock(root, 0);
	try {
		if (action === "export" && file) {
			const folder = realpathSync.native(file);
			if (isPathInside(folder, root)) throw new Error("Use a private recovery folder outside this workspace.");
			writeKeyFile(join(folder, "master.key"), readWorkspaceKey(root));
			return "Saved master.key. Keep this recovery file offline and separate from the backups.";
		}
		if (action === "recover" && file) recoverKeyFile(root, file);
		if (action === "enable" || action === "disable")
			await setKeyStorage(root, action === "enable" ? "keychain" : "file");
		return keyStorage(root) === "keychain" ? "System keychain" : "Private key file";
	} finally {
		lock.release();
	}
}
