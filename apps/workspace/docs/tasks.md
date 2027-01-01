# Follow work in one conversation

Try “Build a trail guide. Draft a page, ask a helper to check the distances and run the project tests.” You can follow each assignment in the same chat.

## Follow the agents

**Subagents** above the message box opens the thread list. Select an active name to open its work directly. **+N** opens the rest. Pending decisions come first. Failures stay in the panel. Completed and cancelled assignments move into history. Use **Back to parent conversation** to return.

**Preview** follows supported saved drafts. Choose **Live draft** above the message box to return to the latest version, or **Preview** on an attachment to inspect that saved copy. **Changes** shows successful writes and edits from this turn. In a local Git project it also shows the latest recognized check for this checkout. For ordinary commands, open **Activity** or expand the tool in chat. **More panels** holds the remaining views. On a phone, close the panel to return to chat. [Workspace controls](chat-and-voice.md#use-the-workspace)

## Assign a live document

[Open the document in Notes](sharing.md#edit-a-document-together). Choose **Edit with subagents** beside **tome**. Ask "Assign Launch brief to two local subagents. Have one revise the opening and the other check the dates. Give them only the document tools." Open **Subagents** to follow the work. You can keep writing while they edit.

For review without changes, choose **Read with subagents**. **Can read** and **Can edit** allow only the main agent. A different chat or an external agent cannot use the document tools to read this page. A model can still receive text that someone puts in a prompt or shares as context.

The agent passes one `documentId` to `spawn_subagent`. If you specify a tool list, include `read_document`. Add `edit_document` only for writers. A helper cannot receive more document access than it had when assigned. It cannot grant access to another helper or move its assignment to a different host.

To assign a [drawing board](sharing.md#draw-together), open **Board options** and choose **Read with subagents** or **Edit with subagents**. Use the board ID for `documentId` and include `read_board`. Add `edit_board` for changes. For example, ask “Have a local subagent check the arrows on the Signup board. Give it read access only.”

## Work in a separate folder

Use a local project at the root of a Git repository with a commit. Give the agent write access only when needed. A writable background subagent normally starts from the latest commit in a separate worktree. Changes you have yet to commit in the original folder stay there. Read-only assignments and foreground work keep their usual folders unless you request `workspace: "isolated"`.

| `spawn_subagent` option        | Result                                                                                             |
| ------------------------------ | -------------------------------------------------------------------------------------------------- |
| `workspace: "auto"` or omitted | Split background writers in eligible local Git projects. Other tasks use their assigned workspace. |
| `workspace: "shared"`          | Use the assigned folder, including its uncommitted edits. Avoid overlapping writes.                |
| `workspace: "isolated"`        | Require a separate Git worktree. Fail if unavailable.                                              |

Automatic worktrees require the Projects and Git services. Remote machines and hosts with private per-chat folders retain their existing execution rules. A worktree separates edits. It shares Git objects and runs with the host’s permissions.

Open **Subagents** and expand completed threads. Choose **Open thread** to test or commit the draft on its own branch. Forking this conversation keeps the same checkout.

## Review a finished worktree

On the host, open **Subagents** in the parent chat. Find a finished subagent in the same project and choose **Inspect worktree**. tome compares tracked files against the common commit and lists paths with local edits separately. Open the thread to inspect new files and staged changes. The parent’s local edits stay in the parent checkout.

- **Integrate** requires a clean parent branch and a clean subagent worktree. Under **Integration method**, choose **Fast-forward** when the parent has no new commits. **Merge** joins both histories in a new commit. **Squash** makes a single parent commit without adding the child history. Select **Integrate** to apply the method. After integrating one writer, refresh the second review.
- **Rebase and fast-forward** rewrites the child commits on the latest parent before advancing it. Use rebase only on an unshared branch. Move any ignored files that would be overwritten, including by intermediate commits. If the rebased files differ from the reviewed merge result, the parent stays unchanged. A completed rebase can remain in the child even if the parent update fails. Choose **Refresh** and inspect both branches before retrying.
- Configure your Git name and email for new commits. Merge and squash use Git’s merged tree and create commits directly, so normal commit hooks do not run. Run your checks again. Use Terminal if your project requires those hooks.
- For conflicting changes, select **Ask agent to resolve in worktree**. This sends a new request to the original writable subagent. Review its commits before integrating. If Git stops on a rebase conflict, tome tries to abort the rebase in the child. If the child is read-only, shared, busy or has local edits, open its thread and clear the blocker or resolve manually.
- If another conversation uses the checkout, you cannot rebase, ask the agent to resolve conflicts or discard the worktree. The same applies if a project uses the checkout or one of its subfolders. Use `git worktree list` to inspect other checkouts.
- Before discarding, commit or move local edits and move untracked and ignored files elsewhere. Entries marked `assume-unchanged` or `skip-worktree` block removal even if `git status` looks clean. Check the index with `git ls-files -v` in the child worktree.
- Choose **Discard worktree → Confirm discard** to remove the checkout. tome checks for a Git lock and unsaved work before closing the checkout’s terminals, including named sessions. The host logs a warning if a terminal cannot close. It checks the checkout again before removal. If an editor saves a file during shutdown, the checkout stays on disk. Review the new file and reopen the terminal if needed. The Git branch and commits remain. Discarding does not undo integration.
- Wait for project work to finish. If either revision changes, select **Refresh** and inspect it again. No integration or deletion happens automatically.

For a new computer, [copy the stopped workspace](desktop-and-cli.md). Keep the main repository and all linked checkouts inside the managed workspace. A database snapshot alone omits project files.

## Check the exact revision

On the host, open **Thread sidebar → Git changes**. Inspect the diff and choose **Mark reviewed**. The short revision beside **Reviewed** identifies the local snapshot. It can change even when the Git commit stays the same. In history, a merge commit’s patch shows changes relative to its first parent.

Ask the agent to run a check through its shell tool, for example `npm test`, `node --test`, `pytest`, `go test ./...` or `cargo test`. **Changes** and **Git changes** show the latest recognized command label and its outcome. Choose **Refresh** after editing outside the app.

- **Passed** means that command exited with zero on a matching snapshot. Check the output for skipped tests and what actually ran.
- **Exit N** reports a nonzero status. **Interrupted** means the tool ended without an exit status.
- **Out of date** means the result cannot verify the current revision. Run the check again.
- **No check for this revision** means no recognized result is available. Terminal commands and compound shell pipelines remain outside this record.

The snapshot includes Git’s reported changes, staged objects and the contents of dirty and untracked files. Ignored files, external services and environment variables can still affect results. A snapshot compares two observations. Files can change between them. [API and limits](http-api.md#local-repository-and-file-edits)
