# Link your computers

Open **Settings → Devices** on the host. The **Machine map** groups paired devices, SSH machines, remote agents and linked hosts. On a paired phone, **Devices** instead lets you check the connection to the host.

Paired devices use this host’s chats and files. SSH targets show where commands can run. Linked computers appear in the same gateway group. Each host decides which chats you can open and whether you can reply, start tasks or transfer a project.

| What you want                           | Connection                                                                     | What moves                                                                    |
| --------------------------------------- | ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| Pick up a chat on your phone            | [Pair a phone](phone.md)                                                       | The phone controls the same running host.                                     |
| Let a person see selected work          | [Invite a guest](sharing.md)                                                   | The guest sees only what the invitation allows.                               |
| Ask a separate agent to check something | [Send a task](subagents-and-a2a.md#send-a-task-from-the-app)                   | One assignment and its result.                                                |
| Work directly in a remote folder        | [Set up a project machine](app-extensions.md#run-a-command-on-another-machine) | Commands run against the configured folder.                                   |
| Read, reply or move one Git thread      | Link your own computers below                                                  | Each computer keeps its own workspace. A move creates an independent project. |
| Retire a computer                       | [Copy a stopped workspace](desktop-and-cli.md#copy-a-stopped-workspace)        | The full supported data folder, including its private key.                    |

## One project on several devices

Choose the computer that will keep the main copy, for example a mini PC. [Select the project folder](desktop-and-cli.md#choose-a-working-folder) on that host and pair your phone and laptop with it. When you open the same project, all three devices use the mini PC’s files. When two devices start from the same version in the text editor, the first save wins. The other device keeps its draft open. Copy the draft and refresh the file before combining changes. This does not protect writes made by shell commands or agents. For parallel coding, [create a separate worktree](chat-and-voice.md#work-with-a-local-repository) for each independent change, then review and merge the branches on the main computer.

A linked computer running its own host keeps its own files. Linking lets you send work and open remote conversations. It does not mirror folders. Choose a [remote project machine](app-extensions.md#run-a-command-on-another-machine) to run commands in its configured folder, or transfer an idle Git thread when the project should move.

## Link two computers

Use only machines you own and a gateway operator you trust. **Linking shows the other computers and their online status. Each computer starts with no access to your chats or tasks.** A machine name identifies the computer. A group name identifies which members can reach one another. Use a different group for every owner. A short-lived link is a secret. Anyone who redeems it in time joins the group.

1. Set up a [trusted gateway](relay.md) with a publicly reachable HTTPS listener, control port and wildcard DNS. For example, point `*.machines.example.org` at the gateway, serve a certificate for that wildcard, and allow TCP 443 and 8443. The gateway terminates TLS and can read the traffic. Host TLS passthrough supports a single address and stays separate from groups.
2. On that gateway, use the same account, grant directory and port settings as the running service. Issue one link per computer. The following names are examples. Substitute your own domain.

```sh
export TOME_RELAY_DOMAIN=machines.example.org
tome relay link home laptop
tome relay link home studio
```

3. On **each** computer, run the following command and paste only its own link at the prompt. Each link works once for ten minutes. Choose a new filename in an existing writable folder. The resulting private file is the persistent credential. Keep it outside your projects.

```sh
tome relay join "$HOME/.tome-machine.json"
export TOME_RELAY_FILE="$HOME/.tome-machine.json"
tome --open
```

4. Open **Settings → Devices** on either computer. Select the other computer in the map. Its card shows connection status. [Allow access](#choose-what-a-linked-computer-can-do) on the computer receiving the work. If you want the mini PC to stay online after closing a window, [enable the background host](desktop-and-cli.md) with the same environment. The machine must stay powered on.

Use the installed `tome` command on the hosts. A standalone gateway uses `tome-tunnel` in place of `tome relay`. For scripted provisioning, the gateway can instead run `tome relay machine home https://studio.machines.example.org https://studio.machines.example.org:8443 studio.json`. Transfer that file privately and skip the join prompt.

## Join from Settings

If an operator already runs a group gateway, ask for the HTTPS control address, the assigned phone address and a one-use invitation for **each** computer. The operator can read traffic and vouches for each machine’s identity. Use a group containing only your own computers.

For the studio computer, replace both example addresses and start the host.

```sh
TOME_MACHINE_GATEWAY=https://studio.machines.example.org:8443 TOME_PHONE_ORIGIN=https://studio.machines.example.org tome
```

Open **Settings → Devices**, paste the invitation within ten minutes and select **Join trusted machines**. The control address must match the invitation. Keep the same environment on restart. tome saves `machines.json` in its data directory and reconnects without another invitation. Treat that file as a private credential. A [stopped workspace copy](desktop-and-cli.md#copy-a-stopped-workspace) leaves it behind.

This replaces the command in step 3 above. Choose one enrollment method per host. The single-host certificate setup in [tome Tunnel](relay.md) uses a different connection and cannot join a group.

## Link device sign-outs

After both computers join the group, you can [link two confirmed phone sessions](phone.md#link-sign-outs). Each computer must agree. This lets either computer unpair those sessions and requires the peers to be reachable for fresh checks. It does not grant any of the machine capabilities below.

## Choose what a linked computer can do

To let your laptop use the mini PC, open **Settings → Devices → Machine map** on the mini PC. Select the laptop and open **Access to this host**. Choose the permissions you need and select **Save access**. The reverse direction has its own settings.

| Permission                 | What the laptop can do                                                                            |
| -------------------------- | ------------------------------------------------------------------------------------------------- |
| Selected chats             | Read up to 256 chosen user chats. **Read all user chats** also includes future user chats.        |
| Start tasks                | Check availability and workload, start a chat with the default agent and follow chats it started. |
| Transfer Git projects here | Send a reviewed project and follow the chats it transferred, if this host accepts projects.       |
| Reply to accessible chats  | Send messages to an agent in chats the laptop can read.                                           |

For example, turn on **Start tasks** and leave **Transfer Git projects here** off to run a new request on your mini PC without sending it a repository. Do the reverse to accept a reviewed transfer while declining new tasks. **Reply to accessible chats** is separate. Leave it off for read-only follow-up.

Open **Read chats by project** to include current and future user chats under a project. **Allow** includes its linked children. **Block** hides the entire branch, even with **Read all user chats**, a direct selection or a chat this computer started. **Inherit** removes the rule at this level. An unrelated copy of a project has no parent link. The rule controls reading and replying. To prevent new work or imports, also disable those switches. **Revoke access** clears the rules in this direction.

**Tasks and replies can run tools under the receiving agent’s permissions.** For example, to follow progress on one job, select just that chat and leave replies off. A helper’s private chat stays separate. Use a [guest invitation](sharing.md) to share with another person.

Select **Revoke access** to stop future requests. This leaves directory visibility, work already accepted and previously received copies in place. Turning off tasks or transfers removes the access they implied unless you also selected those chats. Turning the permission back on restores that access for the same enrollment.

Finish pending transfers before upgrading the gateway and hosts together. Links created before schema 17 need fresh permission choices. Upgrading from 17 preserves exact assignments without adding child access. Replacing either enrollment starts with no grants, even if the hostname stays the same. A pending transfer cannot be redirected to a replacement enrollment.

## Add an SSH machine

On the host, open **Settings → Devices → Machine map → Add SSH machine**. This requires local OpenSSH tools and an account on a computer you trust. Private chat folders disable remote machines.

1. Enter the host name and port. Select **Check fingerprint**. At this stage tome only requests the public host key.
2. Compare the SHA256 fingerprint with one obtained independently from the machine or administrator. Cancel if they differ. Confirm a match to unlock the login form.
3. Choose a unique name, an SSH user and an existing absolute folder. Avoid symbolic links. Pick a system key, a pasted private key with an optional passphrase, a password or **Generate a new key**. For a generated key, authorize the displayed public key on the remote account before continuing.
4. Select **Test and save**. The host verifies the pinned host key and opens the folder before saving the connection. If you close the dialog or wait longer than ten minutes, start over.
5. Choose **Projects → New project → Machine**. Select the machine and name your project. Return to **Agent access** in the map to let the project use it. Also check that the selected profile allows the required tools.

By default tome uses a supported Node.js on a POSIX target. For Windows or a target without Node.js, build the [standalone workers](../../../packages/environments/README.md) into your host. The first connection installs a verified executable under the remote account. **Use Node.js only** prevents installation.

Under **SSH connection**, check the address, fingerprint and folder or **Test connection**. **Remove worker** removes this version of the remote executable. Close active sessions first. **Forget machine** erases the host’s saved login, closes its forwards and disconnects active SSH sessions. It leaves the remote files, authorized keys and installed worker in place. Remove unused public keys on the remote computer. To change a fingerprint, forget the entry and verify the new one separately.

## Choose workspaces for SSH access

For a [configured SSH target](app-extensions.md#run-a-command-on-another-machine), open **Agent access** under its name in the map. New machines added in Settings start with agent access off. SSH aliases configured in the host environment start with access for all workspaces with the required tools. Leave **All profiles and projects with enabled tools** unchecked to select individual workspaces. Choose **Save agent access**. An individual checkbox applies only to that ID.

To share access with linked descendants, open **SSH work by project**. Choose **Allow** on a parent and **Block** on any branch to keep private. A block takes precedence over individual selections and even **All profiles and projects with enabled tools**. **Inherit** removes the local rule. Save with no individual or project grants and the workspace checkbox cleared to turn agent access off. Review the rule if you point an SSH alias at a different computer.

This controls tome’s built-in remote tools. The owner can still use the file browser and terminal. Choosing a project folder sets a working directory. A shell can reach anything the SSH account can access. Use a restricted account or an isolated environment to enforce a filesystem boundary.

With a remote folder configured, open **Computer → Files** in the project chat. The list shows up to 300 entries per page, with folders first. Use **Next page** and **Previous page** in larger folders. **Refresh workspace files** reloads the list. **Refresh file preview** reloads the selected file. Text previews show up to 256 KiB. Use **Upload** in a folder or **Download** in a preview to transfer one file up to 8 MiB.

When you cancel an agent command or write in an SSH workspace, tome waits up to 1.5 seconds for the remote worker to reply. If the outcome is unknown, check the remote files or process before trying again.

## Run or follow work

- Choose a linked computer under **Run on**. In **Remote chat**, choose **New chat**, enter your message and select **Run task**. Only the message travels. The receiving host uses its own files, default agent and permissions. To continue an existing chat, choose it and select **Send reply** if allowed.
- **Auto** considers online peers that allow tasks and have a ready model, prefers the fewest active or waiting chats, and uses hostname order for ties. It does not estimate CPU load or inspect the files the task needs. If you lose the confirmation, retry the unchanged draft in **Devices**. The host keeps the original destination and checks its current permissions. Editing the draft or leaving **Devices** starts a new request, so check the remote chat first.
- An unsent reply stays with its remote chat while you switch between computers or conversations in Devices. Leaving the page clears these drafts.
- **Remote chat** shows up to 100 saved messages per page. It skips compaction summaries and partial replies from failed or cancelled runs. Choose **Older messages** repeatedly to read earlier pages, including transferred messages. Choose **Latest messages** to resume live updates or recover if an earlier page no longer loads.
- Long saved messages show the first 12,000 characters. A live reply shows the latest 12,000. Open the receiving host to see the full text, tools, approvals and files.
- A paired phone accesses a single host. Linking machines and viewing the group are desktop owner operations. Pair with the other host separately for direct phone access.

## Move one conversation

Select the destination in the map. Choose **Move a Git conversation here**, an idle local conversation and **Review transfer**. Check the branch, commit, chat text, uploads, total size and new files. Review the contents of any uploads before sending. The review lists their names and sizes. **Review all tracked files and branch history for secrets**, including deleted files in earlier commits. When ready, select **Move to** and the destination name.

A successful move preserves the current branch and its reachable commit history, staged and unstaged changes, and regular untracked files that Git does not ignore. The destination displays the transferred turns and their uploads. Its agent receives the last 64,000 characters as quoted text, with a notice when earlier text was omitted. You can still open the earlier messages and download the files. In the receiving conversation, connected image and classification tools can use the transferred images when the selected model supports image input. It uses its own settings, credentials and tools. The original files stay in place and the original chat stops accepting messages. Changes after transfer are independent.

Use **Fork here** on the last transferred message to branch with the full transferred history. You can edit requests and regenerate replies added on this host. Both actions keep the transferred history together.

Choose an idle local Git repository root with a named branch, a commit, a complete history and SHA-1 object IDs. The receiver must permit project workspaces. Isolated chat folders cannot receive projects.

Before review, resolve conflicts and check that the current commit, index and working files contain only regular files. Staging the removal of a symbolic link or submodule is insufficient because the receiver checks out the commit first. Use a full checkout for a shallow or sparse clone. If Git hides tracked files with `assume-unchanged` or `skip-worktree`, inspect those files for private edits before clearing the flags. Review the changes again before sending.

The whole snapshot must fit in **15 MiB after encoding**. Encoding adds overhead, so the individual limits below cannot always be combined.

- Git data and files can use up to 10 MiB. The review lists up to 512 untracked files. Check newly staged files and files marked with `git add --intent-to-add` alongside your other tracked edits.
- The conversation can include up to 2,000 visible messages and 512,000 characters including speaker labels. tome checks up to 5,000 stored entries, including internal records. Larger histories are rejected before transfer.
- Up to 64 distinct uploads attached to the transferred messages can travel with the chat, totaling up to 10 MiB. A missing or changed upload can require a new review.

This move excludes ignored untracked files, Git remotes, alternate branches, local hooks, runtime checkpoints, tool output, credentials stored by tome and running processes. Unsent uploads and separate downloads stay on the source. Finish active helpers and resolve pending decisions first. Recreate any environment-specific dependencies on the destination.

## Recover or disconnect

- If the review changes, review again. A new submission or a changed chat stops the initial transfer before it can appear in the retry list. If a confirmation goes missing, the source chat shows **Waiting for confirmation**. On the original host, choose **Resume in Devices** in that chat, then **Resume transfer**. A retry uses the saved snapshot and destination. Keep both computers and their data intact until you see the new chat.
- If tome reports a private tunnel folder error, check that the folder exists and is writable. A failed folder check leaves an unexpired invitation available for another attempt. If the gateway already accepted the invitation, request a fresh one.
- If **Devices** shows **Tunnel address in use**, stop the other instance before reconnecting. To run both computers together, [enroll each with a distinct address](relay.md) and a separate grant file.
- If the host appears offline, verify DNS, certificate, public and control ports. In **Devices**, use **Reconnect now** for the tunnel or **Reconnect to machine group** if the machine list failed to load. A local connection test cannot establish that your public hostname is reachable from cellular data.
- To revoke a computer, run `tome relay revoke https://studio.machines.example.org` on the gateway. Revoke an expired, unused link before issuing a replacement for the same name. Revocation cuts off future access. It leaves files that were already transferred on the destination.

See the [API](http-api.md#owner-machines), [source map](source-layout.md#linked-computers) and [test guide](local-verification.md#linked-computers).
