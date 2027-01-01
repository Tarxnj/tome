# Chat controls and voice

This guide uses the default [keyboard shortcuts](desktop.md#keyboard-shortcuts). You can change or disable shortcuts on each device.

Open a conversation or start from Home. Pick a model in the message input. Open **Thinking level** beside the model name to choose how much effort to spend. The current level appears beside the model. Open the menu to compare the available levels. The menu appears only for models with supported levels. Changing it in a conversation saves the choice for the next request. Search by model name, ID or provider to see matches across connected accounts. Check the provider beside each result. Use the arrow keys to move between results and press Enter to pick a model. With a single search result, Enter selects it directly. With several results, Enter in the search field focuses the first one. Escape closes the picker without changing the model.

If tome cannot save your choice on Home, it still applies to the next chat. Select it again to retry. Once saved, selecting the same level again closes the menu without updating the default.

A dot labelled **Unread reply** marks a new answer in the conversation list. Open the chat to see it. tome clears the dot when the latest answer loads in a visible chat. The dot stays while you read earlier messages, view a search result, open the phone navigation drawer or cover the chat with a full-screen panel. A stopped or failed draft stays in the chat without creating a new unread answer. Paired devices share this read state. Reading a message leaves the conversation order unchanged.

You can switch profiles while a file uploads or the first message sends. Return to the original profile and project to finish the draft or find the new conversation. A late response leaves you on your current page.

If sending the first message fails, the draft stays in the message box. Use **Archive thread** to fold a quiet chat away on the host and paired devices. Open **Archived** and select **Restore thread** to bring it back. A new message also brings it back. **Delete conversation** shows the title and asks for confirmation. Deletion stops work and removes the chat from the workspace and its search index. [Local data and backups](security.md#chat-deletion) can still contain the conversation. On a touchscreen, open the menu beside the title to find these actions. Pin, archive and delete errors appear above the page. When you add several files, each upload finishes separately. If one fails, select it again or send only the files shown above the message box. If the host cannot read an attachment when you send, the message stays unsent. Remove the file and attach a fresh copy.

The [first-use guide](README.md) explains how a conversation, a turn, a parent task and a subagent fit together in the same chat.

A chat opens at the latest reply. New text and tool output stay in view as the message box changes size or you open and close Preview. Scroll up to read an older exchange. New replies from another device leave your place intact. After a disconnect, tome loads the missing pages between your position and the latest reply. Return to the bottom, choose **Jump to latest** or send a message to follow live work again.

tome requests about 80 stored entries at a time. When formatting first loads, tome shows the text before the first formatting marker and a short placeholder for the rest. If a later part needs extra formatting, the text you already see stays visible. Code and formulas can appear as plain text while their formatting loads. If a formatter fails, the conversation stays open in plain text. A placeholder marks each interactive panel so you can still read the surrounding text. Reload after saving any draft to restore formatting. Scroll up and select **Show earlier messages** to read further back. Once you reach the start of the messages on your device, tome asks the host for the next page. It keeps your place and groups each tool result with its call. If the connection fails, retry in the same spot.

Loading more history changes what you can read. It leaves the model’s context unchanged.

## Open a search result

Choose **Search** in the sidebar. Enter a phrase and select a result under **Messages** or **Tools**. tome highlights that occurrence, with the conversation leading up to it. This works even if several messages say the same thing. A note or a group of messages transferred together opens the conversation instead.

Use **Jump to latest** to return to live work. Your draft stays with the chat. Sending from a search result adds a message to the live conversation. It leaves the earlier exchange in place. Use **Quote reply** if you want to refer to the older answer.

Reloading the page keeps your place. If the host is unavailable, choose **Retry**. If the entry no longer exists, tome says so. Opening the result does not give anyone else access to the chat.

### Quote part of a message or file

Highlight text in one message, file preview, inline file change or saved note. Choose **Quote selection** or press **Alt+Q**. On a phone, quoting from a side panel returns you to the chat. The draft keeps your existing text and adds the selected lines, including the relative file path for a file. You can edit the quote or remove it before sending. Press **Escape** to dismiss the action without changing the draft.

Each line starts with `>` so an `@` file reference inside a quote does not add that file to the request. Check the draft for private text before sending it.

## Read a live reply

Text appears as the model sends it. When several sentences arrive together, tome reveals them in short steps. If the provider sends the entire answer at the end, you’ll see the first words only then. You can keep typing while the answer appears.

To show each incoming block immediately, turn on **Reduce motion** in your device’s accessibility settings. Opening a saved conversation always shows the full text. Interactive panels appear as soon as they’re ready.

**Working…** shows how long this view has waited for visible output. After 15 seconds, it also says **Waiting for a reply**. **Thinking…** and an elapsed timer appear when the provider reports reasoning. After five seconds without text, **Waiting for summary** explains the delay. The timer measures time in this view.

A summary opens as the provider sends it. You can read emphasis, lists and inline code as they arrive. Links and images in summaries stay inactive. Select the row to collapse it. After the answer is saved, open **Reasoning summary** to read it again. Some providers send a summary only at the end or supply none. Choosing a higher effort cannot make a provider share a summary.

### If a model stops responding

If a temporary error interrupts a reply, **Retrying in…** shows when tome will try again. You can open **Previous attempt** to inspect a saved partial response. Wait for the final outcome before sending the same request again.

A slow reply can take more than five minutes to start or pause that long between updates. Each model update resets the ten-minute wait. Network keepalives alone do not count. tome ends the call after ten minutes without model activity or one hour in total. Your provider, proxy or network can close the connection earlier. Tools have their own deadlines.

Check **Changes** and any completed actions first. **Draft a follow-up** adds a continuation request to the message box. Review it, choose another model if needed, then send it. tome never resends a timed-out request just because you open the chat. Expand **Technical details** for the exact error. Older chats can show a five-minute limit from an earlier run.

## Interactive answers

Try “Show how my monthly budget changes with the number of seats at $12 a seat. Give me a slider and a graph.” If the model includes a panel, drag the slider or tap the graph to pick a value. With a keyboard, focus either control and use the arrow keys. The total and chart update immediately. A panel also works on a phone.

The chat saves the original reply. Moving a slider or changing a selection updates this view only. Your choices survive the end of streaming. The most recent 128 edited panels keep their values until you reset them, leave the conversation or reload. Changing a value never sends a message, runs a tool or grants permission.

After the reply finishes, choose **Add to draft** to copy the panel title and input values into the message box. Review the text and edit it before sending. This keeps your existing draft, attachments and delivery choice. A read-only conversation or a quote has no draft action. A missing or invalid number keeps the last valid result on screen. Correct the field or choose **Reset** before copying.

The model can include a `tome-ui` block in a reply. A complete example follows.

```tome-ui
<panel title="Team budget">
  <range id="seats" label="Seats" min="1" max="50" value="5"/>
  <number id="price" label="Price per seat" min="0" max="1000" step="0.01" value="12"/>
  <stat label="Monthly cost" value="seats * price" format="USD"/>
  <table label="Compare plans" rowlabel="Plan" columns="Monthly|Annual">
    <tr label="Basic"><cell value="seats*price" format="USD"/><cell value="seats*price*12" format="USD"/></tr>
    <tr label="Plus"><cell value="seats*(price+3)" format="USD"/><cell value="seats*(price+3)*12" format="USD"/></tr>
  </table>
  <plot label="Cost by seats" x="seats" value="seats * price" format="USD"/>
</panel>
```

- Use `number`, `range`, `toggle` or `choice` to define a numeric input before a calculation. A toggle has value 0 or 1. A choice takes `options="Basic:9|Team:29"`.
- For `number`, set `min`, `max` and `step` when you need a specific interval. A step counts from the minimum. For a table, give each row and column a different label and supply one formula per cell. A panel can contain up to three tables, each with one to eight data columns and up to twelve rows. Swipe a wide table sideways, use the buttons below it, or press Tab to focus the table and scroll with the left and right arrow keys.
- Group items with `row` and `box`. Use `text` for a short explanation, `stat` for a number, `bar` for a value with a maximum and `plot` for a curve over a range. Formats include `number`, `percent` (a fraction) and currency codes such as `USD`.
- A `diagram` can draw lines, circles, dots and labels with coordinates on a 320 by 180 canvas. Coordinates and calculations can use earlier input names, arithmetic, parentheses, `pi`, `sin`, `cos`, `abs`, `sqrt`, `round`, `min` and `max`.
- The [panel reader](../plugins/chat/web/answers/panel.ts) accepts a bounded set of elements and formulas. Unsupported markup stays readable as code. Panels cannot load remote content, run scripts or submit forms. Use [Preview](#live-preview) for an actual app.

## Review steps for a reply

Select **Steps** above the message box while the agent works, or type `/steps` in a conversation. **Latest reply** keeps the newest step in view as tool output grows or collapses. Scroll up to read earlier steps at your own pace. Scroll back to the bottom to follow new work again. The current tool opens automatically in Steps. Select any tool to expand or collapse its input, progress and result. If the model supplies a reasoning summary, you can expand that too. **Review in chat** returns you to a pending decision without granting permission.

After the agent answers, choose **Steps for this reply** on a message with saved activity. You can also pick an earlier request from the list in Steps. Use **Load earlier steps** to reach older replies. You can keep reading an earlier reply while a new one runs. Select **Latest reply** to return to the live task.

A [correction](#queue-or-steer) appears in Steps when the agent receives it. A follow-up that waits until the answer finishes starts a new group. For a helper’s activity, open its own thread.

## Follow a tool call

A tool appears in the conversation as soon as the provider identifies the call. **Preparing** means the agent is assembling the request. **Waiting for approval** means it needs your decision. Once the tool starts, the row shows the action, such as **Running command**, or just **Running** if there is no specific label.

| Tool      | What you can see                                                                                                                  |
| --------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Read      | The file path and requested line range when specified. Expand the row for the result after the file passes the consistency check. |
| Write     | The newest lines of proposed content as the model sends them.                                                                     |
| Edit      | The current replacement with removed text in red and added text in green. A number identifies which replacement you’re watching.  |
| Bash      | The command and recent output. Scroll up to pause following the output and scroll back to the bottom to resume.                   |
| Extension | The tool name, status and any progress the extension publishes. Expand the row for details.                                       |

tome uses the file extension for syntax highlighting in reads, proposed writes, replacements and saved changes. An HTML draft can keep its CSS and JavaScript colors even after the opening tag scrolls out of the excerpt. Commands use shell colors. Tool details can also highlight JSON, diffs and status words such as `PASS` and `ERROR`. Text appears immediately while colors load. Unknown formats and very large excerpts stay readable as plain text. A colored status word is part of the tool’s output. Check the exit status to see whether the command succeeded. If the tool reaches its live output limit, expand the row to see how many lines or bytes were omitted. The final result can differ from this live excerpt.

A draft can change, fail or be declined. Check **Changes** for saved edits. Providers that send complete calls in one event can skip the visible drafting phase. A quiet command can stay at **Running** until it exits. Expand a finished command to check its output and exit status.

## Choose how much activity to show

In **Settings → Appearance → Chat activity**, choose a starting view for this device.

| View      | What opens in chat                                                                                                                        |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Standard  | Successful tool calls appear in rows. When two or more consecutive tool messages lead to a saved answer, use **Worked for** to fold them. |
| Compact   | Successful tool messages leading to a saved answer start folded, even for a single call.                                                  |
| Summaries | Standard rows with the model’s saved reasoning summaries open, when available.                                                            |
| Expanded  | Summaries and tool details open together.                                                                                                 |

**Worked for** shows the number of calls, including nested calls, and the elapsed time from the first grouped request to the saved answer, including waits. Click it to change just that group. Failed calls, pending approvals, shared files and appearance proposals stay visible.

This setting changes what you see. It leaves the model, reasoning effort, saved history and other devices alone. **Reset appearance** restores Standard.

## Use the workspace

**Subagents** shows who is working. Select a name to see the assignment. On desktop, the workspace puts **Preview**, **Changes**, **Files**, **Terminal** and **Subagents** first when available. On a phone, the header shows the current panel. Open **More panels** to switch views. [Follow a task from assignment to verification](tasks.md)

Choose **Computer** for live activity, workspace files, browser control and a terminal. **Preview** opens when you select a supported attachment.

Select the file name on a successful read, write or edit to open the current file in **Files**. Choose **Edit file** to change an eligible local text file. **Back** returns to its folder. Select the rest of the tool row to inspect the recorded operation. A successful read shows the returned text below the filename and any requested line range. The live file may have changed since that read.

After an edit or write, select the change totals in the desktop header to open **Changes**. On a phone or smaller window, select the file count above the message box. This count covers distinct paths from successful tool calls since your last message. Where a diff is available, green and red numbers show lines added and removed. Use the repository view for the current Git diff. **Changes** shows successful edits, writes and recognized project checks. Ordinary shell commands stay in Activity. New script edits and writes keep their file names after restart, even when the argument preview is cut short. Use the tabs in one resizable pane. The desktop follows visual browser actions. File operations and ordinary commands stay inline. Opening a preview, changes or a discussion keeps that view in front.

On a phone the workspace opens only when requested and fills the conversation area. Close it to return to your draft and see replies that arrived while it was open. On desktop, **Expand workspace** hides the conversation and **Restore workspace** brings back the split view.

On desktop, open **More panels** and choose a position for the panel to move it to the left, right, above or below the conversation. **Expand chat** keeps the panel out of the way while you write. **Restore panels** returns to the same arrangement.

Choose **Split workspace** to keep two tabs visible. Choose **Side by side** or **Stack panels**. Use the selector in the second panel to switch tabs. When a tab is available, **Split right** or **Split below** places it alongside that panel. Drag a divider or focus it and use the arrow keys. **Home** and **End** jump to the smallest and largest sizes that fit. Double-click the sidebar divider to reset its width. **Expand workspace** gives all panels more room. **Restore workspace** brings chat back. **Close panel** removes one view and **Close split** returns to a single view.

To exchange two open secondary panels, choose the other view marked **(swap)** in the selector. The layout saves the main split ratio. This browser stores nested panels and their dividers for each chat. Open the workspace again to restore that arrangement. Unavailable views drop out when the layout reopens. Narrow windows show one panel and restore the split when there is room.

Expand a Code Mode step to see each nested call, duration and any failure. When a tool supplies a target, the step can still identify it after a restart or a shortened input preview. Check the status before treating a target as a completed change. The host keeps a short output preview for successful writes and edits. Look under **Tool output** for the confirmation and **Script output** for the script result. If a later step fails, earlier writes may already be on disk.

**Needs you** keeps pending decisions above the message input even when you scroll up. Review the request and choose **Decline** or **Allow once**. Open **What will my approval cover?** to see the exact scope and longer-lived choices when available. In chat, press 1 to allow the first request once or 4 to decline. Keys 2 and 3 only work when those extra choices are open. Text entry, open dialogs and the terminal suppress shortcuts.

On a host with [sharing enabled](sharing.md), use **Share** for a guest discussion. Messages in the private message input and posts in the discussion have separate destinations.

Select **Preview** on a PDF to open it in the browser’s PDF viewer. A browser without a viewer can still download the original. PDF preview is for the person reading the file.

## Work with a local repository

Open **Projects → New project → Choose folder**. Choose the root folder of a local Git repository you trust on the host and select **Use this folder**. Start a conversation. Select **Git** in the conversation header for repository actions on a wide screen. You can also open **Thread sidebar** for the same controls. On wide windows, tome remembers your choice for all conversations on this device.

If a project you picked on Home becomes unavailable, your draft stays in the message box. Choose a different project or select **No project** before sending. tome never sends the draft to a different folder automatically.

1. **Browse files** shows the project folder. Use **Next page** and **Previous page** in folders with more than 300 entries. Opening a preview and going back keeps your page. Open a local text file and choose **Edit file**. Save with Ctrl+S or ⌘S. A stale save leaves the draft open so you can copy your changes before refreshing. The editor accepts complete UTF-8 files up to 256 KiB. Paired owners can edit these same files. For an SSH project, [allow editing and check worker support](machines.md#edit-a-remote-file).
2. Choose **Git changes** or the branch name to inspect working and staged changes. Select a path to view its diff. The file list pauses while Git refreshes or saves a change. After **Stage**, open the file under **Staged** to see the version ready to commit. New text files show all added lines before staging. Binary files show a change marker. Expand **Recent commits** to inspect up to 20 local revisions. **Unstage** leaves your working copy intact. When replacing a file with a folder or a folder with a file, stage deletions before additions. To reverse the staging, unstage additions first.
3. Check every staged file, including files staged outside tome. Enter a commit message and choose **Commit locally**. Git uses the host repository and its configuration. A changed index requires another review. Use **Refresh repository** if you edited elsewhere.
4. Select **New worktree** for parallel work. Give it a new branch name. tome opens a separate project and chat at the latest local commit. Uncommitted files stay in the original checkout. If the project was created but opening its chat failed, select **Retry opening chat** in the same dialog. If you already closed it or lost the response, check **Projects** and run `git worktree list` in the repository before creating another worktree. A worktree shares Git objects with its parent. It does not isolate system access.
5. When two or more models are connected, **Run in parallel** lets you send a new prompt to selected models. Each gets its own branch from the latest commit, a project and a fresh conversation. Every run can incur provider charges. The results link to each thread. If a launch fails before creating a worktree, choose **Retry thread** to retry just that model. Check the error and the created projects first. Reopening the dialog keeps your prompt and selects only models that did not get a worktree. Open an existing worktree from its result to avoid creating a second one. The threads are independent once submitted.
6. Press Ctrl and the backtick key to toggle the terminal. Use the terminal for remote operations and diverged branches. [Review a finished subagent](tasks.md#review-a-finished-worktree) on the host.

The Git controls require the host workspace, Git on the host and a project with a shared local folder. The host owner can omit them with `--without-apps git`. [Repository requests](http-api.md#local-repository-and-file-edits)

Select **Mark reviewed** in **Git changes** to record the revision you checked. **Changes** lists checks from the current turn. The revision status in **Changes** and **Git changes** shows whether a check applies to the current project files. A new edit, stage or commit can invalidate the record. Choose **Refresh** after external edits. [Understand the check label](tasks.md#check-the-exact-revision)

### Resolve a local merge conflict

1. Open **Git changes**. Under **Conflicts**, select a path to compare your working file with the current commit.
2. Use the file icon to open the working copy in **Files**. Choose **Edit file**, resolve the conflict and save. Use **Terminal** for a deletion, a binary file or a file too large for the editor.
3. Return to **Git changes** and review the file again. Choose **Stage resolution**. If Git reports conflict markers or whitespace errors, run `git diff --check HEAD` in **Terminal** to locate them.
4. Repeat for every conflict. Check the staged changes and choose **Commit locally** to finish the merge. If you kept every local version, **Merge in progress** still lets you commit the merge.

If a rebase or cherry-pick stopped, continue that operation in **Terminal** after staging your resolutions. For conflicts between a subagent and its parent, [review the separate worktree](tasks.md#review-a-finished-worktree) before integrating.

### Compare revisions and comment on a line

When a list in **Git changes** has more than eight files, use **Search files** to filter by any part of a path. Paging and filtering apply separately to each list. You can still stage or unstage a file and inspect its diff.

To choose commits without typing hashes, open **Git changes → Recent commits → Select range**. Choose one commit or the two ends of an inclusive range. Both directions work. You can also Shift-click to adjust the far end. Pick **Working tree** to include local edits, then choose **Compare range**. The diff starts just before the oldest change you selected.

**Since main** shows what your branch and local edits changed since the last shared commit. If you merged `main` into your branch, the comparison leaves out changes that came from `main`. The button names the detected base branch and appears when Git finds one common base and the list fits. The list includes commits from merged branches. Selecting a merge compares it with its first parent. **Include earlier commits** also shows shared history. The list shows up to 256 commits. Use **Compare revisions** for another branch or older ranges.

1. In the project conversation, open **Git actions → Git changes**. Choose a changed file to inspect your working copy or staged changes. To compare commits, expand **Compare revisions**. For example, set **Base revision** to `HEAD~1` and **Head revision** to `HEAD` and choose **Compare**. To include your latest local edits, check **Compare with working tree** instead of entering a head. The comparison uses the current file contents, including staged changes and new files. Choose **Refresh review** after editing. The base commit stays fixed. If you expand the diff, press Escape to return to the same file in **Git changes**.
2. Select the first line number in the diff. To include more lines, set **Through line** to the last visible line you want in that block. Use one side of the diff, either the old file or the new one. Enter a comment and choose **Add comment**. You can reply, resolve a thread or reopen it. This saves a local review on the host. It doesn’t change Git or send anything to a remote repository.
3. Choose **Refresh review** to check the latest working or staged diff. If you renamed the file, open its new path under **Git changes**. To update a comparison, choose **Compare** again with the same base commit and a new head. **Clear comparison** returns to your current changes.
4. Look for **Suggested location** below the diff. If several ranges match, select one under **Choose a matching location**. Check the line numbers and choose **Move thread**. Until then, the discussion stays on its previous patch.
5. Expand **Original patch** in the moved thread to inspect the first quotation, revision and diff. **Previous reviews** keeps each earlier patch. Choose **Open current thread** there to follow the discussion. **Out of date** means the working snapshot changed or the comparison’s head differs from the checked-out commit.

An **Earlier comment** under a line links back to the original discussion. In the same file, tome checks whether the last quoted line still has the same text and number on that side of the diff. If it moved, tome shows the link under the first exact copy of the full quote. Opening the link leaves the thread where it was. Use **Close previous review** to return to the file list.

To suggest a move, tome checks open threads against the file you opened. The quoted lines must stay together on the same side of a visible diff block. Indentation and trailing spaces can change. When a neighboring line contains letters or numbers, at least one such neighbor must still match. Comparisons with the same base can suggest locations across commits and the working tree. A review of the index or unstaged edits alone stays separate. If the text disappears, you can still reply in **Previous reviews**.

In a private project chat, check the box next to each thread you want the agent to review. Choose **Send to agent**. This sends the full discussion and quoted lines from each selected thread to the model as one message. It can include comments from an old patch. The agent can reply, add a comment on the same patch, or mark a thread resolved. Check for the **Agent** label next to its replies. You can send a thread again after an agent reply. Moving a thread or adding a reply yourself makes it private again until you send it. Earlier messages remain in the chat.

Start from an idle conversation on the host. Both **Read files** and **Git review** must be enabled for the project and its profile. You can send up to 32 threads from one file at a time. Try fewer if the selection exceeds 64 KiB.

The host remembers selected commits and files on this device. A review belongs to one project, conversation and repository folder. **Mark reviewed** records a separate verification decision. If the file mode and text both change, the diff shows the old and new modes above the lines you can comment on. Binary files, mode-only changes and patches too large for the structured diff have no line buttons. [Review requests and limits](http-api.md#file-reviews)

## Commands in chat

Type `/` on Home or in a chat to see the available commands and skills. Use the arrow keys to highlight one. Press Enter, choose **Send** or tap an item to select it. Commands run immediately. Selecting a skill attaches it to your next message. Press Tab to fill in the name and add instructions before sending.

Send or remove pending attachments and selected skills before using a command that opens another page. When you return, the completed command is gone from the message box.

| Type                           | Result                                                                                                                             |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `/theme`                       | Open [Appearance](desktop-and-cli.md#customize-the-desktop-theme) on this device.                                                  |
| `/help`, `/new`                | List commands or start a chat in this workspace. The new chat stays read-only if this one is read-only.                            |
| `/agent`, `/projects`          | Open agent settings or conversations grouped by project.                                                                           |
| `/memory`                      | [View, change or clear preferences](desktop.md#save-personal-preferences) for this agent’s personal chats.                         |
| `/model`, `/permissions`       | Choose the model and effort, or open chat approvals.                                                                               |
| `/context`                     | [Choose a resource or prompt](connections-and-skills.md#add-from-an-app) from a connected app in a private chat.                   |
| `/schedule`                    | [Schedule or cancel work](background-tasks.md) in an owner chat on the host.                                                       |
| `/status`, `/compact`, `/fork` | In a conversation, open usage details, compact context or branch the chat. Compaction can use model tokens.                        |
| `/export`                      | Download the full saved conversation as Markdown, including messages you haven’t scrolled to.                                      |
| `/steps`                       | [Review the actions behind a reply](#review-steps-for-a-reply) or follow the current task.                                         |
| `/stop`                        | Request a stop during an active turn.                                                                                              |
| `/changes`                     | Inspect saved edits and writes since the latest message. Local Git checks can also open this panel. See **Activity** for commands. |
| `/tools`                       | Open tool access for the current agent without leaving the conversation.                                                           |
| `/mcp`, `/skills`              | Open connected apps or saved skills.                                                                                               |
| `/tasks`                       | Return Home for pending decisions, running work and recent chats.                                                                  |

If the connection drops after `/new`, retry in the same open chat with the same settings. tome reopens the chat the host already created. After a successful response, the next `/new` starts a separate chat.

A saved [skill](connections-and-skills.md#slash-command-skills) can also take a message, such as `/weekly-report for design`. When names overlap, tome picks a built-in action first, a saved skill second and a local extension command last. Use **Use a skill** to attach a skill that shares a name with a built-in action. Press Escape to keep the current slash text as a literal message. You can edit the arguments before sending. Clear the slash or replace the draft to use a command again. If you use an input method to compose a character, Enter accepts the character first. Paths like `/usr/local/bin` work as text.

## Continue a conversation

tome uses the first message as the title. It collapses whitespace and shortens long openings locally. Click or tap the title at the top of the chat to rename it. Press Enter to save or Escape to cancel. A later message keeps your chosen title.

Choose **Retry** on a stopped reply to resend the corresponding request in this chat, including its saved attachments and skill. You can do this even after asking another question. Earlier actions may have completed, so check their results before retrying. To explore a different answer from that point in the conversation, use **Regenerate** on a reply. It opens a separate branch.

Attach, paste or drop up to six files at a time. Larger batches stay unsubmitted so you can split them. If an upload fails, only files that finished uploading appear in the message. Choose the missing file again to include it. For a long text upload, the model receives an excerpt marked as truncated.

You can type your next message while the host accepts the previous one. If a send fails, the draft stays in the message input. **Live updates paused. Reconnecting…** means this window has lost its event connection. Leave it open. It refreshes the chat when the same host returns. Before resending a message after an outage, check whether it already arrived.

### Queue or steer

In an existing chat, the message box clears when you send. You can start typing the next message while the host confirms the first. If the request fails, the first message returns above your new draft with the attachments from both.

While the agent works, the button beside Send shows what **Send message** will do. Tap it to switch. **Send follow-up** queues the message regardless of that choice. Shift+Enter starts a new line. Change either [send shortcut](desktop.md#keyboard-shortcuts) in Settings.

| What you want                             | How to send it                          | When the agent reads it                                           |
| ----------------------------------------- | --------------------------------------- | ----------------------------------------------------------------- |
| Correct the task. “Use Canadian dollars.” | **Steer now** and Enter, the default    | At the next break between steps. A running tool can finish first. |
| Add a task. “Then make a printable copy.” | Alt+Enter, or select **Queue** and send | After the current answer. A later correction can arrive first.    |

Corrections sent before the same step arrive together. For example, steer twice to change the currency and the tax rate. The agent sees both before the next model call after a tool finishes. Queued follow-ups wait until the current answer ends. Any corrections still waiting then join those follow-ups in the order you sent them. The agent answers that group together.

On a slow connection you’ll see **Sending correction…** or **Sending follow-up…** above the message box. Once the host confirms the message, you can send another. Look for **Steering** or **Queued** while the agent is busy. A message stays there across reloads and on paired devices until it moves into the conversation. Open the row to read the message and see each attached filename. **Edit** takes your message out of the queue and returns it to that thread’s draft, even if you switch chats while the host responds. **Cancel** removes it. If saving a cancellation fails, the message can still reach the agent. Check the queue and retry if the message is still waiting. If the agent has already taken it, send a correction instead. For a helper, choose **Subagents → Open thread**.

Choose **Stop**, type `/stop` or press Escape in the message box to stop the run. Escape dismisses an open command menu first. The window that stopped the run can return your waiting plain text to an empty draft. It never sends it for you. If you were already typing, or a waiting message includes files or a skill, open **Not sent → Add to draft**. Review the combined text, attachments and selected skill before sending. Each unsent message stays available in that thread until a new message enters the conversation. Stopping does not undo completed actions.

To address a helper, open its thread from [Subagents](subagents-and-a2a.md#follow-a-delegation). The parent’s message box always addresses the parent.

### Find your recent work

The **In progress** list on Home puts pending approvals first, including decisions for subagents. Other subagent activity stays in **Subagents** inside the parent chat. With the sidebar closed, **Recent chats** shows up to three main conversations with messages and no work in progress. Use the sidebar to find older threads. On desktop, hover or focus a message to reveal its actions. On a phone, tap **⋯** below your own message to edit or fork it, or below a reply to quote, regenerate or fork it. **Quote reply** appends the answer to your current draft without sending. An interactive panel becomes a short placeholder. **Copy reply** puts the original text on the clipboard. The pencil under your message lets you edit it and send it as a new branch. Hover or focus a button to identify it. The original conversation stays available.

Open **⋯** beside **Computer** for **Conversation details**. Check total, input and output tokens and estimated cost when available. Input includes **Uncached**, **Cache read** and **Cache write**. **Last request** shows the percentage of the most recent reply’s input that the provider read from cache, when input counts are available. Totals cover the whole conversation. **Usage by response** lists replies loaded on this device. For a partial history, use the timestamps to find a reply or choose **Show earlier messages** in chat to load more. See [Control prompt cost](providers-and-auth.md#control-prompt-cost). A run with several model calls can have several entries. These totals describe past usage. They do not measure remaining room in the model’s context window.

The usage details include replies that report a cost without a token count. Costs are in US dollars. A positive charge below one millionth of a dollar appears as `<$0.000001`. Provider totals can differ from estimates based on published model rates.

Expand **Context and spending** after a reply. The meter shows the current context and how much room is left when the model publishes a limit. The compaction thresholds follow this conversation's saved policy for the selected model. They show when background work can start and when the next request may need to wait. Disabled compaction hides both thresholds; a zero background budget hides the background threshold. tome estimates the share used by instructions, `AGENTS.md`, each selected skill, files, tool definitions, tool results and messages. The estimates divide the current context among those sources.

Use **Spending by** to compare this chat with its subagents. Choose day, month, project or agent, model or machine for a breakdown of saved replies on this host. Dates use UTC. Machine means the execution workspace assigned to the reply. A separate agent host keeps its own records. A fork contributes only new replies to the spending chart. Missing prices are flagged. Deleting history can change the totals.

Token totals count processing across requests. A conversation can reuse the same context many times. Its total token count can exceed the model’s context window. Responses can include instructions, skills, tools and earlier messages in one prompt. The provider usage record covers the whole request, so a skill’s share of the cost cannot be read directly from it.

### Compact a conversation

Use `/compact` to summarize older messages for the model. If the profile or project is paused, resume it first. Your full transcript stays in the chat. To tell the model what to preserve, add up to 2,000 characters after the command. Try `/compact Keep launch dates and unresolved questions.`

While **Compacting context…** appears below the message box, you can draft your next message or open a local command such as `/help`. **Send** and `/compact` are disabled until the manual request finishes. Select **Cancel** to stop the summary. Your draft stays in the box until you send it. You can switch chats or reopen the conversation on another connected device to check progress.

- Open **Context compacted** in the conversation to read the saved summary. A long summary opens at the beginning.
- If the agent is busy, the summary may wait for the next step before appearing.
- **Nothing to compact yet** means the conversation has too little older history to summarize.
- If the request fails, you can edit the command and retry. A draft you typed in the meantime takes priority.
- A scheduled retry can resume when you restart the host. If the selected model is unavailable, your original messages remain. Reconnect the provider or select another model before running `/compact` again.

**Automatic compaction** can run in the background or pause the next model request. The status tells you which is happening. If the summary needs another attempt, the retry timer appears there too. On a context overflow, tome can compact and retry once. A single very large prompt can still exceed the limit. **Settings → Preferences → Compact spacing** only changes the gap between messages.

### Inspect agent instructions

Open **⋯ → Conversation details → Agent instructions** in a chat or a subagent thread. The panel loads on demand. You can select text or choose **Copy instructions**. Review it before sharing. It can contain personal preferences, project guidance and local paths. Only the host owner and paired owner devices can open this panel.

Use **Saved model request** to compare requests before and after changing your settings or compacting a chat. Choose **Earlier requests** to go back 50 at a time. The host records up to 256 recent attempts per chat. It keeps up to 16 MiB of distinct instruction records and always retains the latest one when a write succeeds. Deleting the chat removes these records.

**System instructions** shows the text after request hooks run. Expand a section to see its source, size in bytes and estimated token count. A new chat can be empty until its first request. If the host has no saved requests, it can reconstruct instructions from the chat context without the original request metadata. Providers can apply further formatting.

**Tool access** lists the tools the model could call directly. When [Code Mode](connections-and-skills.md#code-mode) is enabled, **Script tools** lists the names it can call inside a script. The lists can overlap. Older saved requests may list all enabled tools together. The host still checks permissions for each action.

Open a tool under **Active tool schemas** to inspect parameters. Longer lists include a name filter. The filter only applies while it is visible. **Nested** marks an enabled tool available to other tools but absent from that direct request. Under **Agent extensions**, open a name to see its sections, tools, hooks and wrappers. The last extension to wrap a tool or section owns its displayed definition. Earlier wrappers still appear under their own extension. **Export prompt details** saves JSON for the displayed request and timing metadata for its page. It omits the transcript and results. Common credentials are masked, but instructions and schemas can include arbitrary private text. Check the file before sharing it.

### Return to a draft

On Home you can pick a project without losing your draft, even when the project uses a [different workspace](ui-extensions.md#choose-a-workspace-per-project). Switching profiles and back on the same visit restores the draft for each profile. Send or copy a Home draft before leaving the page or reloading.

In an existing chat, switch conversations or reload the same tab to pick up your draft. Each subagent thread has its own draft. You can switch chats during a file upload. The file returns to the original draft when the upload finishes. Wait for it to finish before reloading. Text, uploaded file references, attached context, the selected skill or template and the send choice stay in [this tab](security.md#message-drafts). A missing skill triggers a warning. Check the message before sending it.

Only submitted messages follow you to other devices. tome never sends a restored draft automatically. If the browser blocks storage, drafts can survive switching chats but a reload can erase them. Copy important text before closing the tab. Home has a [separate first connection flow](desktop.md).

## Choose who approves actions

**Edit and fork** creates a new branch with your revised request. **Regenerate** sends the same request again on a new branch. Both keep the original chat intact and carry forward its read-only restriction and approval setting, even for the first request. By default, branches share the agent's workspace and file changes can affect both branches. With [private chat folders](desktop-and-cli.md#give-each-chat-its-own-files), a branch starts with an empty folder. The conversation history still includes earlier messages and tool results.

New workspaces run enabled local tools without routine prompts. Turn on **Settings → Permissions → Ask before acting** to review changes.

In **Agent settings** or **Project settings**, use **Tool approvals** to set a default. **Use workspace setting** follows **Ask before acting**. **Ask each time** pauses for calls without a saved decision. **Auto-approve workspace** lets built-in tools run automatically. Connected apps can still ask. Choose **Save changes**. When a profile works in a project, **Ask each time** takes precedence. Otherwise, if either one uses the workspace setting, **Ask before acting** applies. To override it for built-in tools, choose **Auto-approve workspace** on both.

Select the shield (**Chat approvals**) in the message box or type `/permissions` to change the policy for one chat. On Home, your choice applies to the conversation you create. Choose **Use workspace setting** to follow the workspace preference when the agent uses that default. **Ask for actions** lets ordinary read-only tools run. **Ask each time** asks about tools that have no saved decision. **Auto-approve** lets this chat run its enabled local and connected tools. An explicit denial and read-only child restrictions still apply.

When a tool asks, choose **Allow once**, **Allow in this chat**, **Always allow for this agent**, or **Decline**. Expand **Full arguments** to inspect a long command or the canonical file path. **What will my approval cover?** explains which future calls the grant covers. A decision, standing rule and audit entry commit together. tome redelivers a committed decision if the host stops before the waiting tool receives it.

For clicks, typing, keys and scrolling, tome checks the browser hostname again before resuming a pending action. A change of site blocks that request. For SSH projects, older rules that lack a site can still block an action or require confirmation. To allow an action on the current site, review a new request.

To set a standing rule, open **Settings → Permissions → Add rule**. Choose a profile or project, a tool and a scope. Enter `*` only when you intend the rule to cover every scope for that tool. The form starts at **Always ask**. **Cancel** discards the draft. If a save fails, the draft stays open for you to retry. A failed deletion leaves the rule in place. If the host cannot load the rules, choose **Retry loading rules**.

With **Ask for actions**, built-in [Code Mode](connections-and-skills.md#code-mode) can calculate and inspect allowed tools without pausing for the script itself. Writing a file still goes through the same check as a direct edit. Choose **Ask each time** to review the script too. Manage saved decisions under **Settings → Permissions → Standing rules**.

A [host policy](app-extensions.md#add-an-approval-policy) or connected service can require a decision even in automatic mode. If the only choices are **Allow once** and **Decline**, the choice applies to this call. Check the proposed path and the reason.

Code Mode shows the script and its calls while it runs. You can collapse it at any time. When a successful script returns a file or appearance card, expand **Script source** to inspect the code. Expand a completed step to inspect it again. A failure count identifies partial success. Expand a call to inspect its recorded arguments and any error. Choose **Script output** for the overall result. Earlier writes can remain on disk even when a later step fails.

## Workspace instructions

For instructions you can edit inside tome, choose **tome → Agent settings → System instructions**. For a project, use **Project settings** and check whether instructions follow a parent. Saving these fields keeps them in the workspace database. To keep rules with the source code, create an `AGENTS.md` file in the working folder. To start from an existing text file, choose **Add from file**. It appends the text to your draft. Check the result before you choose **Save changes**. Use a UTF-8 file up to 8 KiB and keep the whole field within 12,000 characters. Later edits to the file do not change the saved text.

Under **Instruction files**, choose which guidance tome can read automatically.

| Choice                   | What reaches the model                                                                                                                       |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Off                      | Only your saved instructions. You can still ask tome to read a file.                                                                         |
| Workspace root only      | Adds the guidance at the top of this workspace.                                                                                              |
| Workspace and subfolders | Also reads guidance along the path to each file you use. This is the default.                                                                |
| Include parent projects  | Adds guidance from linked local parent projects whose folders contain this project. Only private chats you start can use these parent files. |

A profile set to **Off** or **Workspace root only** also limits its project chats. A project's own **Off** setting always applies.

Set the agent’s workspace to a trusted project folder. On a host with private chat folders, put the project and its instructions in that chat's folder instead. For example, put “Preserve an explicit retry count of zero. Run `node --test` after edits.” in `AGENTS.md`, then ask tome to fix the retry policy. In each folder tome checks `AGENTS.override.md`, `AGENTS.md` and `AGENTS.MD` in order. The first file present takes precedence. tome can include this guidance in the model prompt for any chat using that workspace, so leave secrets out.

Automatic loading needs the read tool and a policy that permits reading without a prompt. It skips links, non-text files and files larger than 8 KiB. By default the search stays in your workspace. Subfolder checks follow the path up to 16 levels deep. If you opt into parent projects, tome checks up to 16 linked projects and applies each project's read rules. Parent guidance comes before local guidance. Unlinked folders, remote parents and private chat folders stay outside that search. Instructions alone cannot enable tools or approve actions.

### Add a file by name

Type `@` at the start of a word. Type part of a title or a category such as `@model` to narrow the list. Use the arrow keys and Tab or Enter to pick a suggestion. When two items share a name, check the short description or identifier beneath it. Escape leaves your text alone.

When you select a chat, project, profile or helper in a workspace that allows context, look for a chip above the message. **Recent messages** includes up to six recent text turns from that chat. Both chats must be private, in the same profile and project, with history search available. A project or profile adds its description. A helper adds its task, status and summary. Selecting a name does not read saved account credentials, private instructions or project files. Check earlier messages, descriptions and task text for private details before attaching them. The selected text can remain in the new conversation after you send.

In an existing private chat on this host, a [plugin](app-extensions.md#offer-context-in-chat) can offer **Text context** or **Text and image**. Check the plugin name on the chip. Its tool must be enabled and allowed to run without confirmation. The plugin can read the selected item when you send. The model receives its text and any image. They can remain in the conversation even if you later disable the plugin. For an image, choose a model with image input. When you attach plugin images, keep them and your uploaded model images within six images and 20 MiB combined.

Attach up to six references. The host limits each chat excerpt or plugin text to 6,000 UTF-16 code units and all reference text and metadata together to 24 KiB of encoded data. To keep only the words, click the chip’s **Detach context** button or edit the name in the message. Typing a chat, profile, project, helper or plugin label yourself leaves it as plain text. The host checks access and names again when you send. If access changed or someone renamed a reference, remove its chip or select it again.

People, models, tools and connected apps insert plain text. In isolated folders, all name suggestions are plain text. Choosing a name never switches models, calls a tool or changes access.

Choose a folder to see what’s inside. Picking a file inserts its relative path. The menu shows file names and sizes before loading any content. With private chat folders, open the chat first.

Mention up to four text files with extensions. For example, use `@src/retry.ts` for the file, `@src/retry.ts#L2-L9` for lines 2 through 9 or `@"Project notes/First draft.md"#L3` for a line in a path with spaces. Keep the range outside the quotes. The menu shows candidates from the current folder listing. You can also type a path directly.

When you send the message, tome checks the read tool, approval rules and workspace boundaries. It skips blockquoted lines, hidden paths, links, unavailable files and files larger than 128 KiB. Each excerpt sends up to 12,000 UTF-16 code units to your model provider, along with any relevant folder guidance. The model can tell when the text was shortened. If your policy requires approval, ask the agent to read the file explicitly.

## Inspect a file change

When an edit needs approval, **Proposed replacements** shows the text the agent wants to remove and insert. **Full arguments** shows the entire request. The file stays unchanged until you approve and the edit succeeds.

Choose **Changes** to review saved edits for the current turn. A single small diff opens immediately. For several edits or a large patch, expand the file you want to inspect. Press Escape to return to the control that opened the panel.

After a successful edit, open **Edited file** in chat. The green `+` count shows added lines and the red `−` count shows removed lines. The numbers line up in one column. A removed line uses its original number. Added and unchanged lines use their numbers in the updated file. If you replace line 2, you see a red `2 −` above a green `2 +`.

Choose **Expand diff** for more room. Press Escape to return to the smaller diff. On desktop, choose **Unified** for a single list or **Split** to see each version with its own line numbers. Narrowing the window to phone width switches back to **Unified**. **Copy patch** includes the file and hunk headers even when the preview hides them.

A saved change represents one tool call. Open **Computer → Files** to see what is on disk now. For a whole-file write, tome can compare small text files when it may read the original automatically. Otherwise it shows **Written content**. Shell commands, nested tool calls and external editors can change files without producing a diff in chat.

## Watch tools and read code

The host can run independent `read`, `find`, `grep` and `ls` calls together. If a single model reply includes an edit, command or other sequential operation, its calls run in order. Within a Code Mode script, use `await` on each write that must finish before the next call. For an interactive session, select **Computer → Terminal** and choose the [named shell](app-extensions.md#work-on-a-project) the agent opened. Switching back to **Your shell** leaves its process alone.

[Follow a tool call](#follow-a-tool-call) to see when it starts and whether it needs approval. A tool that reports progress shows a short preview while the row is closed. Expand the row to inspect the arguments and latest output. Tools that only report a final result can stay quiet until they finish. Refreshing the page reloads the current view. The saved result appears in the conversation. Open a shared file's download card to save it.

For a direct shell command, **Exit 0** means the command reported success. A nonzero exit means it reported a different outcome. For example, a test runner can report failing tests or a search can find no matches. Read the output for that exact command. A later successful command says nothing about an earlier failure. tome preserves the assistant’s reply alongside the results.

Code blocks in replies have syntax highlighting. Under **Computer → Files**, open a source file to see its indentation and language colors. Unknown file types and truncated text previews use plain text. **Copy** copies the file preview.

Type `/tools` or choose **Manage tools** in agent settings. Read, write, edit and shell controls appear first. Bash and PowerShell have separate switches. The shared warning stays visible while either shell appears in the filtered list. For read-only work, disable both shells, terminals and any extensions that can change files.

**Run PowerShell** is a separate, optional permission. On a local host with `pwsh` on its startup path (or `powershell.exe` on Windows), open **Manage tools → Coding tools**, turn it on and save. Restart the host after installing a new shell. The switch is off on a new profile and unavailable in SSH projects and read-only runs. The shell starts without loading your PowerShell profile. Its commands can change files even when the file tools are off. To review requests before they run, use **Settings → Permissions** and turn on **Ask before acting**.

Expand a group or search to see other tools. **Save tools** changes access across chats in this workspace. **Cancel** discards your changes. Open **Apps** to select which workspaces can use a connected service.

## Find a file

Open **Chat files** on the desktop or **Files** on your phone. Select **Artifacts** for files the agent shared, **Uploads** for files you added or **All files** for both, including files saved before source tracking. Search by filename or chat title to narrow the latest 100 matches. An unfinished draft stays in Preview. Ask the agent to share a file to keep it here. Choose **Open chat** for the conversation, **Download** for the original, or **Preview** for a supported document or source file. A revision request returns to the original conversation. **Computer → Files** shows the agent’s working directory, which can include files it has never shared.

To try a visual artifact, ask “Make a single HTML page with a styled table and expandable notes. Use inline styles, save it as report.html and share it here.” Keep the file within 256 KiB. Choose **Preview** on the file card. Switch to **Source** to inspect the code. Inline styles and native controls such as expandable details work. The preview blocks scripts, external resources, links and form submissions. Download only files you trust. Markdown offers **Read** and **Source**. For another version, ask the agent to share a revised file.

To search the agent’s workspace, ask “Find all `*.csv` files under reports, search them for Quarterly and share the budget here.” The `find` tool matches names without regard to case. A wildcard pattern with a slash, such as `reports/*.csv`, starts at the selected folder. The `grep` tool searches file contents and `send_file` adds a download to the chat. For folder searches, tome skips files ignored by the workspace’s `.gitignore` rules. You can still ask for a specific ignored file by name if your agent can read it. If a search reports that it is incomplete, narrow the folder or simplify the pattern and search again.

## Use a widget from chat

Ask the agent to make a seat counter as a [tome widget](ui-extensions.md#send-a-widget-to-a-chat) and send the HTML to the chat. Open **Preview** on the file, or find it under **Chat files → Artifacts**.

1. Review the file. The first preview keeps scripts off.
2. For a file you trust, choose **Run widget**. The widget fills the available space in Preview. Click the counter. Wait for **Saved** and the revision number before you close the view.
3. Ask for a second version with the same widget ID. Switch files in **Widget version**. Choose **Older versions** to load another page. Each file keeps its own saved state. Before the new file has saved anything, you can choose **Copy data from version 1** (or the version listed) to start from the nearest earlier file with saved data. Check that you trust the new file first. Copying leaves the older file alone and does not run the widget.
4. To return to an earlier value in the current file, choose **Saved states** and **Restore**. A restore creates a new save. The host keeps the last 32 saves per file.
5. Choose **Stop widget** to return to the static preview.

If a widget suggests a message, read **Widget suggestion** below it. Scroll through long suggestions. Choose **Add to draft** to edit the text in this chat, or **Dismiss** to silence suggestions until you run the widget again. The widget cannot read your message box or send the message.

For a [widget export](ui-extensions.md#offer-a-download), check the name and size under **Widget download**. If the widget offers JSON, read the contents and select **Download JSON**. For other files, choose **Download file** only if you trust the widget. The file stays on this device. **Dismiss download** silences further offers for this run.

Some widgets [offer actions](ui-extensions.md#register-an-action-for-the-agent), such as setting the seat count. To let the agent request an action, open **Manage tools → Interactive widgets** and turn on **Request widget actions** for the profile and any project. In a writable local chat on the host, run the widget and choose **Enable widget actions**. The agent now sees its filename and any action names and types in this chat.

Review each request within a minute. Read to the end, then choose an action or **Decline action**.

- **Send to agent** shares the displayed part of the HTML, saved data or a report of the view size and recent errors. Check for private text.
- **Save changes** applies the displayed edits to the saved data for everyone using the widget. Choose **Reload** to see them. If someone else saved first, ask the agent to read the latest version before trying again.
- **Run action** invokes a named widget operation. This can change shared data and sends the result to the agent.

Choose **Disable widget actions** or stop the widget to end access.

If history becomes unavailable, the widget stops. Choose **Reload widget history** to reconnect, then **Run widget** to start it again. You can review the static file and cancel an installation while history loads.

You can open the saved widget from a paired owner device. The connection count includes separate tabs on the live connection. Two tabs can change different fields at once. If you see **Changes merged**, choose **Reload** to see both edits. If both tabs changed the same field or someone restored a revision, reload before editing again. A guest with a file link receives the file alone. Running a widget here does not add it to Home.

Choose **Work together** to [share a widget](sharing.md#share-a-widget) with other readers or editors. This starts a live session and shows your pointer inside the widget. Choose **Run widget** to work without broadcasting your cursor. Both actions use the file’s saved state.

## Live preview

Try “Make a one-page dashboard for my expenses.” You can ask for early drafts, but opening Preview requires no special wording. [What the model sees](model-context.md) explains when tome suggests saving an early draft. As the agent saves a supported file, **Preview** opens beside the chat if the space is free. If you’re working in another panel or on a phone, select **Live draft** and the filename above the message box. Reopen it there after closing Preview. A new revision can change the live draft. Choose **Preview** on the attachment to inspect the copy that was shared. Closing that copy lets new drafts open again on later turns. When an HTML update is still loading, the preceding draft stays visible with **Refreshing…**.

- For a PDF, use the browser viewer or download the file.
- For local HTML, the draft keeps styles on `<html>` and `<body>`. Scripts start off. Choose **Run** to load scripts and local assets in the same panel. To run an app with a development script, [choose its project entry](#run-a-project).
- A shared HTML copy has no access to the project folder. If it contains scripts, choose **Run this copy** only for code you trust. The sandbox allows inline scripts for that version only. It blocks external scripts, fetch requests and form submissions. Choose **Stop interaction** to return to the static copy.
- **Ask for changes** prepares a message for you to edit and send. **Download** saves this version. Ask the agent to share the finished file in chat to keep an attachment after the host restarts.

Live preview follows local `.html`, `.htm` and `.pdf` files saved with file tools. During a shell command it also checks relative paths named in the command, including files in subfolders. Indirect names, remote edits and unrelated background writes may require explicit sharing. Incomplete files may need another save. The host keeps recent draft pointers in memory. HTML must be UTF-8 and fit in 256 KiB. PDFs can be up to 20 MiB.

When a live HTML page loads scripts, styles or images from its folder, tome watches the requested files. If the build creates a missing folder later, tome checks for it again and reloads the page when it appears. After a long build this check can take up to five seconds. Updates reload the page in batches. Navigating to a different page replaces the watch list. If file watching fails, reload Preview to reconnect.

## Run a project

Try “Build a budget dashboard, open it in Live Preview and check the month picker.” For a multi-file site, the agent can open an HTML entry and load its local assets. For an app, it can start the project's development server inside the same panel. You can keep chatting while the page changes.

The host needs Chrome or Chromium and the Preview and Computer services. You don’t need to install Playwright to use Preview or Screen. In a writable local chat, the agent needs **Run commands** and **Run apps in Live Preview**. Starting a project can execute its code. Review unfamiliar scripts and dependencies first. Saving a manifest alone never runs it.

On the host, open **Preview**. If an HTML draft is visible, select its filename to change the **Project entry**. Use the same panel for local files, development servers and forwarded apps.

1. For a static site, choose **Run** on the draft or enter a relative HTML path such as `site/index.html` and choose **Start preview**. Assets must be under that file’s directory. A saved change to a loaded local file reloads the preview. If the host cannot watch the folder, you can still view the page. Use **Reload** to reconnect.
2. For a trusted project with dependencies already installed, enter its `package.json` path and choose **Start preview**. This runs `npm run dev` on the host. The server needs to honor the loopback address and port tome supplies. Servers with live updates can refresh the running page as files change. On rapid edits, tome briefly waits for the browser to pick up a change before saving the same file again. If the page falls behind or the server doesn’t send updates, choose **Reload**.
3. In a remote project, start the server on its assigned machine, [forward its port](app-extensions.md#run-a-command-on-another-machine) on the host and choose that forward in Preview. If the list is unavailable, choose **Retry** to refresh it.
4. Click, type or scroll inside the app. In **Desktop**, drag the divider to resize the page beside chat or choose **Expand workspace** for more room. The page adapts to the host panel without reloading. After a quick drag, Preview requests a fresh picture at the new size. If the connection drops during a resize, tome tries again once. Choose **Retry resize** if the app still doesn’t fit. **Restore workspace** puts the panel back beside chat.
5. Choose **Phone** to test a fixed 390 × 844 layout. Choose **Desktop** to fit the panel again. The host starts in Phone view in a narrow portrait window. Everyone sees the selected view. Joining from a phone or opening a guest link leaves the layout alone.

On a paired phone, open **Files → Preview**. Swipe up or down on the running page to scroll. Tap a field in the app, type in the box below the preview and choose **Insert**. If sending fails, the text stays in the box. If the host switched layouts, wait for the new picture and tap the field again before choosing **Insert**.

You can choose **Stop** on the host or a paired phone. It closes the viewer and any development process tome started. It leaves an independently started remote server running. On Linux and macOS, a development server launched by Preview also stops if the host quits unexpectedly. A program that detaches into a separate process group can keep running.

Leave Preview open if the connection drops. If the host already started the app, tome rejoins it without starting another server. It also retries when the picture stops arriving. You may see **Loading preview…** while the page draws its first frame or changes size. If it stays blank, choose **Reload**. If someone stops the session, you’ll see the draft again when one is available.

If the project folder changes or you reconnect a forwarded port, start a fresh preview. A guest’s permission to use the previous preview ends with that viewer.

On a cold start, tome allows up to 30 seconds to connect to Chromium. The project’s development server can take additional time to start. If the browser times out, check that Chrome or Chromium opens on the host, then try again.

When nobody is watching, tome pauses frame capture after two seconds. The project can keep running for up to three idle minutes. Reopening Preview resumes the same session while it is available. The host supports three simultaneous previews. If the browser disconnects or the development server exits, tome releases its slot. Fix the startup error and run the project again. Phone view simulates a screen size. Test touch, keyboards and hardware features on a real device before shipping.

### Can the agent test the app I see?

Ask “Run this project's tests, fix any failures, then rerun them. Tell me which screens you checked.” The agent can check the running page title and reported errors with `preview_app`. With shell access the agent can run the project's tests against the same files, including browser tests when the project has them. **Screen** shows a separate browser for public sites. It cannot open localhost or observe your clicks in **Preview**. If the preview reports an error, choose **Ask for a fix**, review the message and send it. A failed Vite update can leave the last working page on screen. Save the corrected file or reload to check the current version.

## Create and share documents

To write together in a chat, open **Notes** and select **New document**. In a private local chat, you can [attach a passage](sharing.md#let-the-agent-help) to identify one occurrence of a repeated sentence. Ask tome to revise it or invite a collaborator to [edit the page with you](sharing.md#edit-a-document-together). To sketch an idea, choose **New board** in Notes. [Draw together](sharing.md#draw-together), attach the current view to a message or type `@` to share the diagram with tome.

For an illustration, ask a [connected image generator](providers-and-auth.md#generate-images-and-classify-information) to make one.

To share a generated file, the agent reads a regular file of up to 20 MiB. If it changes during the read or has extra hard links, save a fresh copy and try again.

Ask “Create a proposal and budget. Share both files here.” With file access and a suitable installed program or connected service, the agent can produce Word, Excel, PDF or PowerPoint files. Open the downloads in your usual editor. Each file can be up to 20 MiB.

For a revision, attach the original `.docx` or `.xlsx` and say what to change. For example, “Change B2 to seven hours, preserve the formulas and share the revised workbook.” In a writable local chat the agent gets a working copy and can use its available tools to inspect or edit it. tome preserves the original download. Check the returned file in your usual editor.

Choose up to six nonempty files at a time. Each upload is limited to 20 MiB. A trusted workspace can [suggest text or prepare files](ui-extensions.md#suggest-text-and-prepare-files) before you send. Check the resulting name and size in the draft.

Chat includes up to 12,000 characters per text attachment. PNG, JPEG, GIF and WebP images can accompany the text. The browser can display AVIF and BMP images inline. The model receives only their file details. Other binary attachments supply metadata. For documents without a local reader, include the relevant text or page images.

## Speak to an agent

1. Open the microphone button in the message input. It shows which speech service will receive the audio.
2. Choose **Dictate a draft** to edit the words before sending. Choose **Start voice call** in an existing conversation to send each spoken request when you pause.
3. For host transcription, **Finish dictation** or **Send now** ends the current utterance early. You can also pause briefly. Keep speaking while a task runs. **Queue** places the next request after it. **Steer now** delivers it at the next supported interruption point.
4. Use **Mute**, **Interrupt reply**, or **End call** in the call controls. Ending the call releases the microphone. The chat retains its transcript, accepted tasks and pending approvals. Use the chat's stop control to cancel a task.

Replies use the browser or operating system's speech synthesis when available. Spoken and typed messages use the same tools, approvals and model settings. tome holds input audio in memory for transcription. The speech service controls its own retention.

### Speak replies locally

If this device lacks a usable voice, install [eSpeak NG](https://github.com/espeak-ng/espeak-ng) on the host. Set `TOME_ESPEAK_CLI` to its executable name or absolute path when starting the app. Combine it with local transcription for a two-way conversation.

```sh
TOME_ESPEAK_CLI=espeak-ng TOME_WHISPER_MODEL=/path/to/ggml-tiny.en.bin npm start
```

In a voice call, tome reads up to the first 3,000 characters of a reply. Some characters, including many emoji, count twice. If a character would cross the limit, playback ends before it. The full text stays in chat.

With host speech enabled, the device plays the WAV audio and the microphone waits until playback ends. Interrupting a reply cancels playback. If you unplug the microphone, reconnect it and start a new call. See [local verification](local-verification.md) for a repeatable two-turn test.

### Use local transcription

A trusted local voice adapter can also be a `.cjs` file. tome runs it with the current Node executable and passes the same arguments and standard input as the native tool.

For a small English model, install [whisper.cpp](https://github.com/ggml-org/whisper.cpp) on the tome host and obtain its `ggml-tiny.en.bin` weights. Set the model path when starting the built app. Set `TOME_WHISPER_CLI` to the executable path if `whisper-cli` is outside the host's PATH.

```sh
TOME_WHISPER_MODEL=/path/to/ggml-tiny.en.bin npm start
```

Open **Voice input**. Check for **Whisper on your host**, choose **Dictate a draft**, say a short sentence and pause. Check that the draft matches your words before sending. In an existing chat, **Start voice call** submits each complete utterance automatically. A call uses turn-by-turn transcription and optional speech playback. It does not dial phone numbers.

The local process reads one WAV clip through standard input and exits. It accepts one clip at a time and reloads the model for each clip. The model and executable stay on your host. The app never switches from a failed local model to a cloud service automatically. Your chat model and connected tools can still be remote.

To check both paths with a recorded sample, build the app, install Chromium, then supply a short WAV with one spoken phrase and a trailing second of silence. Give the test a word from the phrase. It uses a temporary workspace and a scripted assistant.

```sh
TOME_WHISPER_MODEL=/path/to/ggml-tiny.en.bin \
  node apps/workspace/plugins/voice/test/local-voice.browser.mjs /path/to/speech.wav forward
```

### Keep the model loaded

For frequent speech, a compatible server can keep the model in memory. Unset `TOME_WHISPER_MODEL` first. Run these commands in two shells.

```sh
whisper-server -m /path/to/ggml-tiny.en.bin --host 127.0.0.1 --port 8080 --inference-path /v1/audio/transcriptions
```

```sh
TOME_TRANSCRIPTION_URL=http://127.0.0.1:8080/v1/audio/transcriptions \
TOME_TRANSCRIPTION_MODEL=local npm start
```

The same settings work with a hosted multipart transcription endpoint. Supply its credential using `TOME_TRANSCRIPTION_KEY` on the server. Model sign-ins and microphone credentials have separate scopes. For an embedded recognizer, supply `voice: { label, transcribe }` to `createTomeServer`.

### Troubleshoot the microphone

Without a host recognizer, a browser that offers speech recognition can use its own speech service. Availability depends on the browser, OS, language and microphone permission. Its service may send audio to a provider. A loopback transcription endpoint keeps voice input on the host. Use HTTPS or localhost for microphone capture. If the browser refuses permission, check the site and operating system settings. If recognition reports a network error, retry after reconnecting, choose a local model or dictate into the message box with your device keyboard. If the desktop webview lacks capture or playback, try the local URL in a current browser.

### Reuse voice in another tome app

Use `openVoiceCall()` from `@tome/browser/voice` to handle utterances, mute, reply playback and hang-up. Pass the transcript to your own conversation or job. On the server, `createHttpTranscriber()` from `@tome/ai/audio` accepts a recording and returns text. tome uses both public entry points.

## Watch an agent use its computer

On desktop, visual computer tools open **Screen** when they start. Successful commands fold into the transcript. Expand a row to inspect its output or open **Activity** to see the history. A pending approval leaves the pane closed. Close the pane or choose a tab to keep that choice for the current run.

The agent can inspect up to 80 visible controls and headings at a time. Each result gives a point on the current screen. If the next control is below the visible area, ask the agent to scroll and inspect again.

When the agent opens a page, **Activity** shows its title or the web address if the title is still loading. tome retries while Chromium starts. If startup fails, the host releases the browser process. On disconnect or browser shutdown, the host stops waiting for page loads and commands, even if the browser cannot acknowledge the close request. Check that the host account can run the selected browser, then choose **Retry browser** in **Computer → More panels → Screen**. To select a different browser, set `TOME_BROWSER_PATH` to the executable file and restart the host. A missing or non-executable override disables browser launch until you fix or unset it. With no override, tome checks common installation folders and absolute directories in `PATH`. The rest of the workspace remains available if the browser fails.

On narrow screens, chat stays visible while tools run. Tap **Computer** to see the latest activity, files or browser. In **Screen**, **Take control** hands the browser to you. Tap to click or swipe vertically to scroll. Use **Return control** to let the agent continue. If you open the same screen on two paired devices, closing one keeps your control on the other. Closing the last screen releases the pause. If the browser connection breaks, the agent regains control and the screen reconnects. Check the page before continuing. The old tab and unsaved form entries may be gone.

Open **Terminal** to run commands on the host. Connected owner devices see the same shell for an agent by default. A host with private chat folders shares a shell only across devices viewing the same chat. When the connection returns, the panel picks up from the last byte it displayed. The host keeps up to 128 KiB of output from each live shell. A notice appears if the shell produced more than it could keep while you were away. If the oldest character is cut off, the snapshot starts with the next complete character. **Reset** starts a fresh local or default SSH shell for everyone connected to that terminal. Save your work first. With [remote tmux](app-extensions.md#run-a-command-on-another-machine), **Reset** reconnects to the existing session and commands can keep running. Exit the remote shell to end it.

## Read an attachment beside chat

Choose **Preview** on a supported file. Markdown opens in **Read** mode. **Source** shows the original Markdown. Source files use syntax highlighting where available. Text previews accept up to 256 KiB. Use the divider to resize the panel, or press Escape to dismiss it. On a phone use **Close** or swipe right from the left edge.
