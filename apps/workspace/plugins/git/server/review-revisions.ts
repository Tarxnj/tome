import { createHash } from "node:crypto";
import { parsePatch } from "diff";
import { HttpError } from "@tome/spine/http";
import type { ReviewAnchor, ReviewSelection, Comparison } from "../review-contract.js";
import { commands, patchOptions } from "./revision.js";

export interface ReviewCapture {
	id: string;
	selection: ReviewSelection;
	path: string;
	patch: string;
}
export interface ReviewScope {
	project: string;
	channel: string;
	folder: string;
}

export function selectionKey(selection: ReviewSelection) {
	return selection.kind === "commits"
		? [selection.kind, selection.base, selection.head]
		: [selection.kind, selection.snapshot, selection.staged];
}
export function reviewId(scope: ReviewScope, selection: ReviewSelection, path: string) {
	return createHash("sha256")
		.update(JSON.stringify([scope.project, scope.channel, scope.folder, selectionKey(selection), path]))
		.digest("hex");
}

function validPath(path: string) {
	if (
		!path ||
		path.length > 4096 ||
		path.includes("\0") ||
		/^(?:[/\\]|[A-Za-z]:)/.test(path) ||
		path.split(/[/\\]/).some((part) => !part || part === "." || part === "..")
	)
		throw new HttpError(400, "Choose a file in this comparison.");
}

export function reviewRevisions(scope: ReviewScope) {
	const command = commands(scope.folder);
	const git = (...args: string[]) => command.git("--no-replace-objects", ...args);
	async function compare(base: string, head: string): Promise<Comparison> {
		if ((await git("rev-parse", "--show-prefix")).trim())
			throw new HttpError(409, "Open the repository root to compare revisions.");
		async function resolve(ref: string) {
			const control = [...ref].some((character) => {
				const code = character.charCodeAt(0);
				return code <= 32 || code === 127;
			});
			if (!ref || ref.length > 256 || control || ref.includes(":") || ref.startsWith("-") || ref.includes(".."))
				throw new HttpError(400, "Choose a commit or branch revision.");
			const value = (await git("rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`)).trim();
			if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value)) throw new HttpError(409, "Revision is not a commit.");
			return value;
		}
		const selection = { kind: "commits", base: await resolve(base), head: await resolve(head) } as const;
		const raw = (
			await git("diff", "--no-renames", "--name-status", "-z", selection.base, selection.head, "--")
		).split("\0");
		const files = [];
		for (let index = 0; index + 1 < raw.length; index += 2) {
			const status = raw[index];
			const path = raw[index + 1];
			if (status && path) files.push({ status, path });
		}
		return { selection, files };
	}
	async function capture(selection: ReviewSelection, path: string): Promise<ReviewCapture> {
		validPath(path);
		let patch: string;
		if (selection.kind === "commits") {
			const comparison = await compare(selection.base, selection.head);
			const file = comparison.files.find((file) => file.path === path);
			if (!file) throw new HttpError(404, "File is not in this comparison.");
			patch = await git(
				"diff",
				...patchOptions,
				`--diff-filter=${file.status}`,
				selection.base,
				selection.head,
				"--",
				path,
			);
		} else {
			const repo = await command.status();
			if (selection.snapshot !== repo.snapshot) throw new HttpError(409, "Revision changed. Refresh the file list.");
			const file = repo.files.find(
				(file) => file.path === path && (selection.staged ? file.index : file.worktree) !== ".",
			);
			if (!file) throw new HttpError(404, "File is not in this comparison.");
			patch =
				file.worktree === "?" && !selection.staged
					? await command.diff(file, false)
					: await git(
							"diff",
							...patchOptions,
							...(selection.staged ? ["--cached"] : []),
							`--diff-filter=${selection.staged ? file.index : file.worktree}`,
							"--",
							path,
						);
			if ((await command.status()).snapshot !== selection.snapshot)
				throw new HttpError(409, "Revision changed. Refresh the file list.");
		}
		return { id: reviewId(scope, selection, path), selection, path, patch };
	}
	async function outdated(selection: ReviewSelection) {
		if (selection.kind === "commits") return (await command.head()) !== selection.head;
		return (await command.status()).snapshot !== selection.snapshot;
	}
	return { compare, capture, outdated };
}

export function reviewQuote(patch: string, anchor: ReviewAnchor) {
	const files = parsePatch(patch);
	if (files.length !== 1) throw new HttpError(409, "This diff has no commentable text lines.");
	for (const hunk of files[0]?.hunks ?? []) {
		let old = hunk.oldStart,
			next = hunk.newStart;
		for (const line of hunk.lines) {
			const prefix = line[0];
			if (prefix !== " " && prefix !== "+" && prefix !== "-") continue;
			if (
				(anchor.side === "old" && prefix !== "+" && old === anchor.line) ||
				(anchor.side === "new" && prefix !== "-" && next === anchor.line)
			)
				return line.slice(1);
			if (prefix !== "+") old++;
			if (prefix !== "-") next++;
		}
	}
	throw new HttpError(409, "Choose a visible line on the correct side of this diff.");
}
