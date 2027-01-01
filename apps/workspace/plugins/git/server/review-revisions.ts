import { createHash } from "node:crypto";
import { patchHunks } from "../../coding/patch-hunks.js";
import { HttpError } from "@tome/kit/http";
import { reviewHunk, type ReviewAnchor, type ReviewSelection, type Comparison } from "../review-contract.js";
import { emptyTree } from "./branch-history.js";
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
	if (selection.kind === "worktree") return [selection.kind, selection.base, selection.snapshot];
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
	async function compare(base: string, head: string | null, snapshot?: string | null): Promise<Comparison> {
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
		const commit = base === emptyTree(base.length) ? base : await resolve(base);
		const repo = head === null ? await command.status() : undefined;
		if (snapshot !== undefined && snapshot !== null && repo?.snapshot !== snapshot)
			throw new HttpError(409, "Revision changed. Refresh the file list.");
		const selection: ReviewSelection = repo
			? { kind: "worktree", base: commit, snapshot: repo.snapshot }
			: { kind: "commits", base: commit, head: await resolve(head ?? "") };
		const raw = (
			await git(
				"diff",
				...patchOptions,
				"--name-status",
				"-z",
				selection.base,
				...(selection.kind === "commits" ? [selection.head] : []),
				"--",
			)
		).split("\0");
		const files = [];
		for (let index = 0; index + 1 < raw.length; index += 2) {
			const status = raw[index];
			const path = raw[index + 1];
			if (status && path) files.push({ status, path });
		}
		if (repo) {
			const tracked = new Set(files.map((file) => file.path));
			for (const file of repo.files)
				if (file.worktree === "?" && !tracked.has(file.path)) files.push({ status: "?", path: file.path });
		}
		return { selection, files };
	}
	async function capture(
		selection: ReviewSelection,
		path: string,
		listed?: Comparison["files"],
	): Promise<ReviewCapture> {
		validPath(path);
		let patch: string;
		if (selection.kind === "working") patch = await command.diff(path, selection.staged, selection.snapshot);
		else {
			const pinned = selection.kind === "commits";
			const files =
				listed ??
				(await compare(selection.base, pinned ? selection.head : null, pinned ? null : selection.snapshot)).files;
			const file = files.find((file) => file.path === path);
			if (!file) throw new HttpError(404, "File is not in this comparison.");
			if (!pinned && file.status === "?") patch = await command.diff(path, false, selection.snapshot);
			else {
				patch = await git(
					"diff",
					...patchOptions,
					`--diff-filter=${file.status}`,
					selection.base,
					...(pinned ? [selection.head] : []),
					"--",
					path,
				);
				if (!pinned && (await command.status()).snapshot !== selection.snapshot)
					throw new HttpError(409, "Revision changed. Refresh the file list.");
			}
		}
		return { id: reviewId(scope, selection, path), selection, path, patch };
	}
	async function inspect({ selection, path, patch }: ReviewCapture) {
		if (selection.kind === "commits") {
			return { outdated: (await command.head()) !== selection.head, added: /^new file mode /m.test(patch) };
		}
		const repo = await command.status();
		const file = repo.files.find((item) => item.path === path);
		// Git can stage the rename while leaving edits in the working copy.
		return {
			outdated: repo.snapshot !== selection.snapshot,
			added:
				selection.kind === "worktree"
					? /^new file mode /m.test(patch)
					: file?.index === "A" || file?.worktree === "?" || file?.worktree === "A",
		};
	}
	return { compare, capture, inspect };
}

export function reviewQuote(patch: string, anchor: ReviewAnchor) {
	const hunks = patchHunks(patch);
	if (!hunks.length) throw new HttpError(409, "This diff has no commentable text lines.");
	const section = reviewHunk(hunks, anchor);
	const end = anchor.endLine ?? anchor.line;
	if (section && end >= anchor.line && end <= section.end) {
		const sign = anchor.side === "old" ? "-" : "+";
		const quote = section.hunk.lines
			.filter((line) => line[0] === " " || line[0] === sign)
			.slice(anchor.line - section.start, end - section.start + 1);
		if (quote.length === end - anchor.line + 1) return quote.map((line) => line.slice(1)).join("\n");
	}
	throw new HttpError(409, "Choose consecutive visible lines on one side of the same diff hunk.");
}
