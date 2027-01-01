import { canAdministerWorkspace } from "../../../src/extensions/app-registry.js";
import { randomUUID } from "node:crypto";
import { patchOptions, commands, withVerification } from "./revision.js";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { checkoutInUse, discardRisk } from "./checkout.js";
import { branchHistory, recentCommits } from "./branch-history.js";
import { completedWork } from "./completed-work.js";
import { AgentIdSchema, GitAction, WorktreeAction, trySchema } from "@tome/shared";
import { definePlugin } from "../../../src/extensions/v1.js";
import { assertSafeWorkspaceDir } from "../../../src/security.js";
import { HttpError, parseSchema, readJsonBody, sendJson } from "@tome/kit/http";
import { ReviewActionSchema, ReviewSelectionSchema } from "../review-contract.js";
import { initializeReviews, reviews } from "./reviews.js";

export const gitApp = definePlugin({
	name: "git",
	version: "1",
	async start(context) {
		const { db, options, runtime } = context;
		await initializeReviews(db.sqlite);
		const changing = new Set<string>();
		return {
			async handle(request) {
				const { req, res, url, method } = request;
				const route = url.pathname.match(/^\/api\/projects\/([^/]+)\/git(\/reviews)?$/);
				if (!route?.[1] || !trySchema(AgentIdSchema, route[1]).success) return false;
				if (!canAdministerWorkspace(request)) throw new HttpError(403, "Use the host for repository actions.");
				const channel = url.searchParams.get("channel");
				if (channel !== null && (await db.getChannel(channel))?.agentId !== route[1])
					throw new HttpError(404, "Conversation unavailable.");
				const project = await db.getAgent(route[1], channel ?? undefined);
				if (
					project?.projectMachine !== "" ||
					project.hidden ||
					project.paused ||
					db.isolateWorkspaces ||
					options.disabledApps?.includes("projects")
				)
					throw new HttpError(404, "Open an active local project.");
				const folder = assertSafeWorkspaceDir(
					project.workspaceDir,
					db.dataDir,
					db.sensitiveInternalPaths(),
					db.workspacesDir,
				);
				if (route[2]) {
					if (!channel) throw new HttpError(400, "Open a conversation to review changes.");
					const review = reviews(db.sqlite, { project: project.id, channel, folder });
					if (method === "POST") {
						const action = parseSchema(ReviewActionSchema, await readJsonBody(req, 32768));
						if (action.kind === "send") {
							await runtime.sendReview(channel, { project: project.id, folder, action });
							sendJson(res, 200, await review.open(action.review));
						} else sendJson(res, 200, await review.act(action));
					} else if (method === "GET") {
						const id = url.searchParams.get("id");
						const file = url.searchParams.get("file");
						const base = url.searchParams.get("base");
						const head = url.searchParams.get("head");
						const snapshot = url.searchParams.get("snapshot");
						if (id !== null) sendJson(res, 200, await review.open(id));
						else if (base !== null || head !== null || url.searchParams.has("worktree")) {
							const working = url.searchParams.get("worktree");
							if (
								(working !== null && (working !== "1" || head !== null)) ||
								(working === null && snapshot !== null) ||
								url.searchParams.has("staged")
							)
								throw new HttpError(400, "Choose a head revision or the working tree.");
							const comparison = await review.compare(base ?? "", working ? null : (head ?? ""), snapshot);
							sendJson(
								res,
								200,
								file !== null ? await review.file(comparison.selection, file, comparison.files) : comparison,
							);
						} else if (snapshot !== null || file !== null) {
							if (snapshot === null || file === null)
								throw new HttpError(400, "Choose a file and its revision together.");
							const selection = parseSchema(ReviewSelectionSchema, {
								kind: "working",
								snapshot,
								staged: url.searchParams.get("staged") === "1",
							});
							sendJson(res, 200, await review.file(selection, file));
						} else sendJson(res, 200, await review.history());
					} else return false;
					return true;
				}
				const requireIdleProject = async () => {
					if ((await runtime.listChannels({ agentId: project.id })).some((c) => c.busy || c.waitingApproval))
						throw new HttpError(409, "Wait for the project’s active work to finish.");
				};
				const worktree = url.searchParams.get("worktree");
				if (worktree !== null) {
					if (method !== "GET" && method !== "POST") return false;
					const action =
						method === "POST" ? parseSchema(WorktreeAction, await readJsonBody(req, 1024)) : undefined;
					if (action) await requireIdleProject();
					sendJson(
						res,
						200,
						await completedWork(context, project.id, channel, folder, worktree, changing, action),
					);
					return true;
				}
				if (!existsSync(join(folder, ".git"))) {
					if (method !== "GET") throw new HttpError(409, "Repository unavailable.");
					sendJson(res, 200, null);
					return true;
				}
				const { git, head, status, diff } = commands(folder);
				if (method === "GET") {
					const commit = url.searchParams.get("commit");
					if (commit !== null || url.searchParams.has("history")) {
						const current = await head();
						const tip = url.searchParams.get("tip");
						if (tip !== null && current !== tip)
							throw new HttpError(409, "Revision changed. Refresh the file list.");
						if (commit === null && url.searchParams.get("history") === "branch") {
							sendJson(
								res,
								200,
								current ? await branchHistory(git, current, url.searchParams.get("all") === "1") : null,
							);
							return true;
						}
						const records = current ? await recentCommits(git, current) : [];
						if (commit === null) sendJson(res, 200, records);
						else {
							if (!records.some((row) => row.hash === commit))
								throw new HttpError(404, "Choose a recent commit.");
							const patch = await git(
								"--no-replace-objects",
								"show",
								...patchOptions,
								"--diff-merges=first-parent",
								"--format=",
								commit,
								"--",
							);
							sendJson(res, 200, { patch });
						}
						return true;
					}
					const path = url.searchParams.get("file");
					if (!path) {
						sendJson(res, 200, await withVerification(db, folder, await status()));
						return true;
					}
					const patch = await diff(path, url.searchParams.get("staged") === "1", url.searchParams.get("snapshot"));
					sendJson(res, 200, { patch });
					return true;
				}
				if (method !== "POST") return false;
				const action = parseSchema(GitAction, await readJsonBody(req, 16384));
				if (changing.has(folder)) throw new HttpError(409, "Another repository operation is active.");
				changing.add(folder);
				try {
					if (action.kind !== "review" && action.kind !== "worktree") await requireIdleProject();
					const repo = await status();
					if (action.snapshot !== repo.snapshot)
						throw new HttpError(409, "Repository changed. Refresh and review again.");
					if (action.kind === "review") {
						await db.sqlite.run(
							"INSERT INTO tome_app_verification(folder,reviewed) VALUES(?,?) ON CONFLICT(folder) DO UPDATE SET reviewed=excluded.reviewed",
							folder,
							repo.snapshot,
						);
						sendJson(res, 200, await withVerification(db, folder, repo));
						return true;
					}
					if (action.kind === "worktree") {
						if (!/^[0-9a-f]{40,64}$/.test(repo.head))
							throw new HttpError(409, "Commit the project before creating a worktree.");
						await git("check-ref-format", "--branch", action.branch);
						const workspaceDir = join(db.workspacesDir, `tree-${randomUUID()}`);
						await git("worktree", "add", "-b", action.branch, "--", workspaceDir, repo.head);
						try {
							const child = await db.createProject({
								...project,
								name: action.branch,
								title: "Project",
								projectMachine: "",
								workspaceDir,
								defaults: { parentId: project.id, model: true, instructions: true },
								a2aExposed: false,
							});
							sendJson(res, 201, { id: child.id });
						} catch (error) {
							if ((await checkoutInUse(db, workspaceDir)) || (await discardRisk(commands(workspaceDir))))
								throw new HttpError(
									409,
									"Worktree kept. Check Projects and run git worktree list in Terminal before retrying.",
								);
							await git("worktree", "remove", "--", workspaceDir);
							await git("branch", "-d", "--", action.branch);
							throw error;
						}
						return true;
					}
					if (action.kind === "commit") {
						if (repo.files.some((file) => file.conflict))
							throw new HttpError(409, "Resolve all conflicts before committing.");
						if (!repo.merging && !repo.files.some((file) => file.index !== "."))
							throw new HttpError(409, "Stage files to commit first.");
						await git("commit", "-m", action.message);
					} else {
						const side = action.kind === "stage" ? "worktree" : "index";
						const file = repo.files.find((entry) => entry.path === action.path && entry[side] !== ".");
						if (!file) throw new HttpError(409, "Review this file in the changes list first.");
						const overlapsAnotherPath = repo.files.some(
							(other) =>
								other[side] !== "." &&
								(other.path.startsWith(`${file.path}/`) || file.path.startsWith(`${other.path}/`)),
						);
						if (action.kind === "stage") {
							if (overlapsAnotherPath && file.worktree !== "D")
								throw new HttpError(409, "Stage the deleted paths first.");
							if (file.conflict) {
								await git(
									"--no-replace-objects",
									"diff",
									...patchOptions,
									"--check",
									"HEAD",
									"--",
									file.path,
								).catch(() => {
									throw new HttpError(
										409,
										"Check for conflict markers or whitespace errors with git diff --check HEAD.",
									);
								});
								if ((await status()).snapshot !== repo.snapshot)
									throw new HttpError(409, "Repository changed. Refresh and review again.");
							}
							await git("add", ...(file.conflict || file.worktree === "D" ? ["-u"] : []), "--", file.path);
						} else if (overlapsAnotherPath) {
							if (file.index !== "A") throw new HttpError(409, "Unstage the added paths first.");
							await git("rm", "--cached", "--", file.path);
						} else await git("reset", "--", file.path);
					}
					sendJson(res, 200, await withVerification(db, folder, await status()));
					return true;
				} finally {
					changing.delete(folder);
				}
			},
		};
	},
});
