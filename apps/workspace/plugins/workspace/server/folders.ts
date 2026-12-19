import { readdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import type { WorkspaceFolders } from "@tome/shared";
import type { TomeDb } from "../../../src/storage/database.js";
import { HttpError } from "../../../src/http/http-body.js";
import { assertSafeWorkspaceDir } from "../../../src/security.js";

function visible(name: string) {
	return !!name && !name.startsWith(".") && !/[\\/\0]/.test(name) && name.trim() === name;
}

export async function workspaceFolders(db: TomeDb, query: URLSearchParams): Promise<WorkspaceFolders> {
	if (db.isolateWorkspaces) throw new HttpError(403, "This host uses private chat folders.");
	const root = query.get("root") ?? "home";
	const path = query.get("path") ?? "";
	const parts = path ? path.split("/") : [];
	if ((root !== "home" && root !== "workspaces") || path.length > 500 || !parts.every(visible))
		throw new HttpError(400, "Choose a folder from the list.");
	try {
		const base = await realpath(root === "home" ? homedir() : db.workspacesDir);
		const directory = join(base, ...parts);
		if (relative(directory, await realpath(directory))) throw new HttpError(400, "Choose a folder without a link.");
		assertSafeWorkspaceDir(directory, db.dataDir, db.sensitiveInternalPaths(), db.workspacesDir);
		const entries = await readdir(directory, { withFileTypes: true });
		const folders = entries
			.filter((e) => e.isDirectory() && visible(e.name))
			.map((e) => e.name)
			.sort((a, b) => a.localeCompare(b));
		return { directory, folders };
	} catch {
		throw new HttpError(400, "This folder is unavailable. Choose another folder or enter the full path.");
	}
}
