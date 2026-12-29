# Saved reports

Use **Reports** to answer questions across the conversations in one profile, such as which project used the most tokens this week or which chats still need a decision. Reports run locally while the host is available. They are off by default. You can manage reports from the host or a paired phone with [workspace administration](phone.md#grant-workspace-administration).

## Make a report

1. Open **Settings → Plugins** on the host. Enable **Reports** and choose **Open reports**.
2. Choose **New report**. Start with **Conversation overview**, **Usage by project** or **Needs attention**.
3. Choose the time period. Enter a phrase in **Messages containing** to include only chats where a user or assistant message contains that phrase in the period. Leave the field blank to include all matching chats.
4. Choose **Preview results**, then **Save report**. Preview leaves no saved definition. Saving runs the report again.
5. Use **Run now** for a new result. Use **Saved result** to see earlier results and **Export CSV** to download the selected table. Treat downloaded files as private.

When you select a saved result, check the period and phrase beside the table. They belong to that run. Older results may lack filters. **Edit** and **Run now** use the current report definition.

**Usage by project** groups chats by project ID. It keeps personal chats separate from a project named Personal and adds IDs to distinguish identical project names. If your saved script groups by name, save a copy of your edits before you reapply the template.

The time windows are all time or the last 7, 30 or 90 UTC calendar days, including today. The period filters chats by activity and limits the usage records counted. Text matching selects chats. It does not limit usage to individual matching messages.

## Ask tome to write the report

With Reports enabled, ask in an ordinary chat on the host.

> Check the reports guide. Write a tome-report that lists chats with pending approvals, newest first. Include the project, title and last active date.

tome can propose a JavaScript function body in a fenced `tome-report` block. **Review report** opens that draft. Check the code and the time period before running it. A message by itself cannot create or run a saved report. You can also open **Report code** in the editor and paste just the body.

```tome-report
return {
  columns: ["Project", "Chat", "Last active"],
  rows: chats
    .filter(chat => chat.state === "waiting")
    .map(chat => [chat.project || "Personal", chat.title, chat.active.slice(0, 10)])
};
```

The script receives `today` as a UTC date string and `chats` sorted by most recent activity. The input includes user-started conversations for the selected profile. Each item has these fields.

| Field                       | Meaning                                                                                                                                                            |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `title`, `project`, `model` | Conversation title, project name and current model ID. The title can be the opening text when a summary is unavailable. A personal chat has an empty project name. |
| `projectId`                 | Project identifier. A personal chat has an empty string.                                                                                                           |
| `active`                    | ISO timestamp of the last message or chat creation.                                                                                                                |
| `state`                     | `waiting` for a pending approval, otherwise `running` for an active turn or `idle`.                                                                                |
| `pinned`, `unread`          | Boolean flags for a pinned chat and an unread assistant reply.                                                                                                     |
| `calls`, `tokens`           | Calls with recorded usage and total recorded tokens, including supported specialist calls.                                                                         |
| `cost`, `unpriced`          | Total recorded cost in USD and the count of token-bearing calls without a usable price. Missing prices can make a total incomplete.                                |

Scripts run inside a fresh sandbox without direct access to tools, files, network requests, the database or chat transcripts. They return a table with 1–12 distinct column names and up to 500 rows. Each row must match the columns and contain only strings up to 512 characters, numbers, booleans or `null`. Results must fit in 64 KiB. Scripts are limited to 16,384 characters, 32 MiB of VM memory and 1.5 seconds of execution. When a selection exceeds 1,000 chats or the serialized input size limit, narrow the period or phrase.

## Refresh and remove reports

Turn on **Refresh automatically** to refresh after relevant chat changes, at startup and on an hourly check. If a script fails, the last successful result stays available. Changes in an unrelated profile won’t retry a failed script on the same input. Choose **Run now** to retry immediately, edit the report, or wait for the selected data or UTC date to change. Interactive runs can return a busy response when three scripts are already running.

The host keeps up to 32 report definitions and the latest 12 successful results per report in the workspace database. Names must be unique within a profile. **Delete report** removes the definition and its stored results. Turning the plugin off stops refreshes and keeps saved work. Previous results can retain a chat title or usage after the source changes. Delete the report and any exports to remove those copies.

Results appear in the order the host saved them, newest first, even after a clock correction. If another run saves a result while yours is still running, refresh the report before trying again. A delayed failure cannot replace the newer result.

See the [host API](http-api.md#saved-reports) for creating, running and editing reports from a local client.
