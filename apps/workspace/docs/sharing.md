# Work with someone in a chat

Choose **Share** in a chat you started. You can see who joined, invite another person or change one person’s access. Guests open the link in a browser without installing tome. A private link requires access to your network. A temporary guest link works without a VPN.

Unused single-use links keep their original expiration after an upgrade. You can view or withdraw them under **Manage invitations**. A standard invitation shares discussion posts. The agent, chat history and running preview stay private until you grant access. Check existing rules for notes, files and shared items before inviting anyone.

## Choose how to connect

| Goal                                  | Use                                                          | Access                                                        |
| ------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------- |
| Open my workspace on my phone         | [Pair my device](phone.md)                                   | Owner access to chats, tools and decisions                    |
| Let someone follow progress           | Viewer invitation                                            | Read posts in one discussion                                  |
| Let someone suggest changes           | Collaborator invitation                                      | Read and post in one discussion                               |
| Let someone direct the agent          | [Grant steering](#steer-the-agent-together)                  | Send a request, steer an active turn or queue a follow-up     |
| Let someone try a site                | [Share the running preview](#share-a-running-app)            | Watch the same screen or interact with it                     |
| Run work on another computer          | [Send a task](subagents-and-a2a.md#send-a-task-from-the-app) | A separate agent receives your request and uses its own tools |
| Give someone an independent workspace | [Separate host](hosting.md)                                  | Their own machine or VM, workspace, accounts and storage      |

## Enable invitations

Sharing is off by default. Open **Share → Open Devices** in the chat or **Settings → Devices** on the host. Choose [Connect Tailscale](phone.md#set-up-the-host) under **Phone access**. Under **Guests**, choose **Enable invitations**. Inviting a guest does not require pairing a phone. The guest needs network access to your computer's private HTTPS address. If they use a different network, the network owner can [share just the computer](https://tailscale.com/docs/features/sharing) with their Tailscale account and restrict access to HTTPS on port 443. That network invitation is separate from the chat invitation.

**Pause guest access** blocks requests over the private address while leaving your paired phones connected. Existing invitations and sessions can work again when you re-enable access if they are still valid. Remove a person from the discussion to revoke their access.

For an explicitly configured [proxy](phone.md#other-connection-options) or [gateway](relay.md), set `TOME_SHARING=1` alongside `TOME_PHONE_ORIGIN` or `TOME_RELAY_FILE` and restart the host. The guest needs access to that address. Keep the desktop port private.

## Invite a guest without a VPN

For a short demo, install `cloudflared` on the host and make it available to tome on the system path. A [Cloudflare Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) gives guests a temporary public address. Cloudflare can read the shared traffic. Use private sharing for sensitive work.

1. On the host, open **Settings → Devices → Guests → Temporary guest links**. If the program is missing, choose **Get cloudflared**, install it and select **Check again**. Choose **Start guest links** to make the connection.
2. Open **Share → Invite people**. If private invitations are also enabled, select **Join without a VPN**. With only temporary sharing enabled, every new link uses the temporary address.
3. Send a separate invitation to each person. They can join in a browser without installing a VPN or pairing a device.
4. When finished, choose **Stop guest links** in Devices. This closes the temporary connection and revokes its invitations and sessions. Private invitations stay valid.

Pausing private access leaves the temporary address running. Only invitations created for that address work there. The address excludes host settings, owner pairing and other workspace APIs. Give each guest a new link after a disconnect or host restart.

## Send an invitation

From an ordinary chat you started, choose **Share → Invite people**. On a small screen, look for the people icon. Enter a name for the person, choose **Viewer** or **Collaborator** and create a link. For example, invite Maya as a collaborator to check an invoice.

Choose **Copy link** for each invitation before closing the window. While one copy is pending, the button stays disabled even if you create another link. Wait for **Copied** on the current link, then send it privately. If copying fails, select the link and copy it manually. Do not send a pairing code.

The first person to accept a standard link gets its role. A standard link expires after 24 hours and works once. Anyone holding it can claim the invitation before the intended recipient. The name is the label you chose. It does not establish the person's identity. Confirm the recipient through a channel you trust. After joining, bookmark the page in the same browser. It works for seven days or until you remove access. A new browser needs its own invitation.

Guests open the link in a browser and choose **Join discussion**. They can follow the discussion in their device’s light or dark appearance. The **Agent** tab appears when they can steer. The **Preview** tab appears when you share the running app. Withdrawing history hides the chat text and turns off steering while leaving the discussion available. Removing the person ends the session.

## Manage invitations

In **Share → Manage invitations**, choose **Links**. Select the discussion, its project and children, the entire workspace, or one listed item. Workspace and project links include future discussions. An item link shows just that item, without the posts or read receipts. A project link gives no direct file-system access. The host must already have a reachable sharing address.

Choose a role, how many people may join, the link lifetime and the length of each browser session. A one-person link uses the name on the invitation. A reusable link asks each guest to pick a name. Anyone who gets the link can claim a place. Joining again in another browser counts as another use. Send links privately. A name alone does not verify anyone’s identity.

| Role          | Within the selected scope                                                    |
| ------------- | ---------------------------------------------------------------------------- |
| Viewer        | Read discussion posts and shared items.                                      |
| Participant   | Also post messages.                                                          |
| Editor        | Also edit items where editing is enabled.                                    |
| Administrator | Also create invitations with fewer permissions and revoke links they issued. |

A role never grants access to approvals, sign-in credentials or the terminal. Grant steering, preview interaction and private history separately. An administrator cannot appoint more administrators. They can share only items visible to them. If an item is read-only or allows selected actions, they can share it for reading only. Unused links from a former administrator stop working when they lose authority. Review the sessions they already granted and withdraw them when necessary.

For more help, choose a scope under **Roles** and assign **Administrator** directly to a person. Review the result and choose **Save changes**. The two optional permissions above **Effective access** start off. Changes to those checkboxes save automatically. They apply only to the selected scope, even if the role also grants access to child discussions.

- **Manage groups and see guests in this scope** lets the person create and edit groups using guests who joined at that scope. They can assign group roles within their own permissions. They cannot change individual roles, blocks, groups with stronger permissions or groups with guests from other scopes. They must close active links before deleting a group.
- **Close other people’s links and withdraw their grants in this scope** lets the person stop new joins or withdraw access from ordinary links, including links created by the owner. Links granting stronger permissions directly or through a group stay protected.

When you manage links for the workspace or the current project, **Created in another chat** marks links at that same scope. You can close those links or withdraw their grants from here. Invitations limited to another chat or item stay in the original chat.

Clear either checkbox to withdraw that permission. Changing the assigned role clears both. Administrators appointed by group or invitation receive neither permission from that group or link.

To manage a team, use **Groups** to name it and select members. In **Roles**, add a role at the same scope. New links can enroll people in this group. Expired guests leave the selection. Deleting the group closes its links and releases unclaimed names. People who joined keep any access they hold separately.

### Review one person’s access

Open a person in **Share** or choose **Effective access** under **Roles**. The owner can see the direct roles, groups, links and limits that apply in this chat. Select an item under **Roles** to check its read or edit permission.

Choose a different role to preview the result. Review whether the guest can post, edit shared items, steer the agent, use the running preview or stop a task. Choose **Cancel** to keep the current settings or **Save changes** to apply them. If access changed in the meantime, choose **Retry**. Keyboard focus stays on the person’s access review. Check the new result and choose **Save changes** again.

Under **Roles**, **Viewer** adds a role. For example, an editor in the Studio group can still edit after you assign Viewer. To limit this person without replacing their role, open the person in **Share** and choose **Make read-only in this chat**. Review the result and choose **Save changes**. The limit also pauses invitation management here. Other chats and host permissions stay the same.

Choose **Remove this chat’s limit** to preview what the remaining grants would allow. A limit never grants access. If the guest loses the only role that let them read this chat, they lose access to it.

Removing an extra role preserves independent grants. A block takes precedence. Access limits, including project limits and viewer restrictions under **People and groups**, can narrow a role. Plugin roles appear while their plugin is available.

**Close link** prevents new joins. **Withdraw access** also removes the grants and group membership issued by that link. An independent role or a separate group can still grant access. To end a person’s entire session, remove them from the original chat.

If an attachment is removed or an extension stops listing an item, the owner can still select it in **Links** to close or withdraw its invitations. New invitations require an available item.

**Activity** shows the latest 100 decisions for the scopes you can manage. The host keeps up to 5,000 entries locally and omits invitation secrets. Guests with administration access see only their own actions.

## Review work together

1. Choose **Share → Open discussion → Draft from last reply**. Remove private details, then select **Post**. You can also type a new message.
2. Maya writes “Show the tax separately.” Her message appears under her name. When a guest wrote the latest post, the conversation list shows who replied.
3. Select **Add to private draft**. The suggestion is appended to your unsent private message as a quote with the guest name and shared message number. A file mention such as `@budget.csv` inside a quoted line stays text. Type the mention outside the quote to include a permitted file. Review the text, selected tools and chat approvals. Send only what you want the agent to do.
4. If the agent requests a decision, use **Needs you** above the message input. The result stays in your private chat. Post an edited summary to share it.

A post can contain up to 6,000 characters. Each invitation allows up to 1,000 posts per discussion. Retrying a post with the same message ID and text counts only once. Everyone invited can read the latest 100 posts, including messages from before they joined. Use a new chat for a different group. Drafts survive switching workspace tabs within an open chat. Post before reloading or leaving the chat.

## Steer the agent together

1. Invite Maya as a **Collaborator**. Once she joins, confirm it was her. Choose **Share → Maya**.
2. Under **Chat history**, select **Share replies** or **Share both sides**. Review the history first. Replies can contain private information.
3. Turn on **Send and steer the agent**. Maya can now open **Agent** in her browser. **Send** starts work. While work is running, **Steer now** sends an instruction during the turn and **Queue** saves it for later. Multiple collaborators can use the same agent.
4. Check the name on each instruction in the chat. **Share** shows who can steer and who sent the last guest request, even while the agent is busy. The host assigns the name from the invitation.

A guest with steering access sees their own pending requests above the input in **Agent**. Open one to read it, **Edit** to return it to the draft, or **Cancel** to withdraw it. The host sees the guest’s name beside the waiting message. Only the sender can withdraw it. Guests need steering permission at the time of withdrawal. A message already taken by the agent stays in the conversation.

Only give steering to someone you trust to direct this agent. The agent uses your model credits and can use this chat’s tools, connected accounts and existing context. The owner handles approvals. **Discussion** posts never trigger work. Stopping a turn requires separate task access.

Even a viewer invitation makes a chat shared. A reusable link counts before the first person joins. A project or workspace link also covers new chats in its scope. Sharing removes **Work on this device** from each affected chat.

New requests in shared chats omit private history search (`search_history`) and app setup (`app_access`). Both tools recheck access when called. After all links and memberships end, the next request can use these tools if enabled. Grant **Work on this device** again if you still need it.

To end steering, clear the checkbox. Changing the direct invitation role to **Viewer** or choosing **Keep chat private** also clears it. A posting or history limit pauses steering. Revoking access blocks new requests. It does not cancel work the host already accepted.

## Share a running app

If the guest loses the screen, choose **Reconnect preview**. A failed insertion keeps unsent text in the box. Check the app before trying again.

Open a local HTML page or development project in [Live Preview](chat-and-voice.md#live-preview). While it runs, choose **Share**, select a person who joined this chat and set **Live preview** to **Watch** or **Interact**. Guests see a **Preview** tab when access is available. A viewer can watch. A collaborator with **Interact** can click, scroll and type. On a phone, swipe vertically to scroll. To type, tap a field and insert text using the box below the app.

Everyone sees one shared screen. Actions can change the app and affect other viewers. Keep private data off that screen. Set the permission to **Private** to remove access. A posting restriction temporarily reduces interaction to watching. Changing the person’s direct invitation role to **Viewer** sets **Live preview** to **Watch** if they could interact. A history restriction pauses the preview.

Only the current local preview is shared. Stopping or restarting it ends the grant. The guest link never publishes a server port or grants desktop control. You cannot share a forwarded port this way. Project and workspace rules cannot grant steering or a preview in another conversation.

## Presence and read receipts

The chat header shows the initials of active guests or a count on narrow screens. Open **Share** to see people marked **Here now** first. Select a name to inspect or change permissions. **Joined** means someone accepted the link but is no longer reporting presence. **Invited** means nobody has accepted it. Viewing the list does not mark any post as seen. Each invitation identifies one participant. Tabs using the same invitation share a position. All paired devices count as the owner. Use a separate invitation for each person.

A visible guest page checks in about every ten seconds, including while using the agent or preview. The owner checks in while viewing the discussion. After 30 seconds without a check-in, the person appears offline. **Seen by** means the bottom of the shared discussion appeared on that participant’s screen. It cannot confirm that someone read the text. A hidden tab pauses updates. Going back to an older page cannot move the saved position backward.

Only shared posts have receipts. Visiting a private chat or opening an attachment sends no receipt. Removing an invitation ends its presence in the discussions it could access.

## Project limits

Open **Share → Project limits**. Choose **Entire workspace**, **This project and its children** or **Only this conversation**. The workspace, every linked parent, the local project and the conversation must allow an action before a guest can use their own grant. If a parent is missing or the links form a loop, guest access pauses until the links are repaired. A child can restrict access further. It cannot override a parent’s restriction. **Blocked elsewhere** marks a permission that another scope has turned off. Turn off posting, shared history, file downloads or stopping work independently. Turning off stopping still allows guests with that permission to see task status.

For example, to pause all guest downloads, choose **Entire workspace** and clear **Download shared files**. Each switch saves independently, so changing downloads keeps a history limit set in another tab. A previous download link stops working on the next request. Individual settings remain saved. Posting limits pause edits, steering and preview interaction. History limits also hide Notes, extension content and live previews. Stop permission remains separate.

Limits apply to existing links as well as new invitations. Turning a switch back on restores earlier grants. To remove a guest permanently, revoke that guest in the individual discussion. Each invitation starts in one chat. Only an explicit access rule can extend it to more discussions. A paired owner device has the owner's access.

## Give a person access to more discussions

1. Invite a guest once. On the owner’s screen, open **Share → People and groups**.
2. Select the existing invitation. To apply one rule to several invitations, select them together and name the group. The group records that selection. It does not enroll future guests automatically.
3. Choose the conversation, its project or the workspace. Project rules cover child projects. Both broad scopes include future user-started discussions, including histories imported into that scope. Start with viewer access. Editor access also permits posting where the project and chat allow it.
4. A guest opens the original link and selects an available discussion. Changing discussions never grants private history or task controls. Choose individual items to share with everyone in that discussion. **Individual grants only** removes the discussion-wide grant and leaves separately granted access in place.

If a guest loses access to an additional discussion while viewing it, the browser returns to the original invitation and checks access again.

A block overrides grants. Viewer limits editor access in every affected discussion, including the original invitation. For example, a workspace Viewer rule pauses a collaborator’s editing and steering even if one project says Editor. Removing the Viewer rule restores the saved role and grants where allowed. A broad Editor rule cannot promote a direct viewer in the original chat. The list shows which project supplied each inherited rule. Open a chat in that project to change its rule. If more than one rule applies, check each source before removing a restriction. Revoke the original invitation to end access everywhere it was used.

## Share one item with one person

In the target discussion, open **Share**, select a person and expand **Files and shared items**. Choose the attachment or extension item they need. Use [Notes](#share-notes) to share a note group. People with access from a project or group can receive individual items here too. Task control and private history stay with the original invitation in its own chat.

For a private review, set the item to **Individual grants only** first. Removing an individual grant still leaves any discussion-wide access in place. Recheck each broad grant before inviting more people.

## Change or end access

Each invitation starts without task or chat history access. Open **Share** and select a person to change their permissions. Inside **Discussion**, **Manage access** opens the same panel.

| Setting                                                 | What the person can do                                                  |
| ------------------------------------------------------- | ----------------------------------------------------------------------- |
| Viewer or collaborator                                  | Read discussion posts. A collaborator can post as well.                 |
| No task access, see task status, or see status and stop | See no activity, check whether the chat is busy, or also stop a turn.   |
| Keep chat private, share replies, or share both sides   | See no chat text, assistant replies, or both user messages and replies. |

If another tab changes a guest’s role, task access or chat history first, tome rejects your edit and refreshes the settings. Review all three before trying again.

Guests cannot open the [agent instructions panel](chat-and-voice.md#inspect-agent-instructions), even with steering or history access. While guest access is active, tome leaves the owner label and saved personal preferences out of new instructions. This does not clear earlier messages or hide information the agent can read from a project.

History includes up to 50 earlier and future messages. A guest can read up to 16,000 characters per message. Replies can quote private details. Review earlier messages before you enable history. Guests cannot approve actions. Steering lets them ask the agent to use tools. Stopping a turn cannot reverse a completed action.

To share a file with Maya, open **Share → Maya → Files and shared items → Files for Maya** and choose **Download** beside the attachment. To stop her downloads even when the whole discussion can download the file, choose **Block for this person**. This also stops new requests through a saved link. **No individual grant** removes her override and restores any discussion-wide access. Previously downloaded copies stay with the recipient.

Choose **Share** and select a guest. Choose **Make read-only in this chat** and **Save changes** to stop new posts, or remove the person to revoke their link and browser session. Removal applies to the next request. While a guest is reading, the host can report changes immediately. The browser checks back about every three seconds when nothing changes, pauses in a hidden tab and checks again when the guest returns. It cannot recall text someone already read or saved.

Removing someone keeps their existing posts. Turning off the feature prevents access while disabled. Remove members before switching it off if they should stay revoked after you re-enable it. A full SQLite backup includes posts and hashed grants. The portable conversation export leaves them out.

[API and request examples](http-api.md#discussion-access) · [Security boundaries](security.md#discussion-invitations) · [Source map](source-layout.md)

## Share notes

From a chat you started, open **Thread sidebar → Open notes**. Enter a title and choose **Create group**. Add a note, then edit it or move it up or down. Choose **+ New group** for another topic. Notes stay separate from chat messages and do not start an agent turn. You can work privately with invitations disabled.

Open **Group settings** to rename or delete a group. When sharing is enabled, choose **All guests can read** or **All collaborators can edit** to share all its notes, documents, boards and author names with the discussion. An invited person opens **Shared notes** in their discussion. Viewers can only read. Editors can add, change, reorder and remove notes, including notes written by someone else. The name beside a note identifies its last editor. Only the owner controls the group title, visibility and deletion.

Choose **Selected people** to start with no readers. Pick **Can read** or **Edit if allowed** for each invitation. A viewer can only read. Changing between selected and all-guest access clears positive individual grants. **Block for this person** stays in force across group changes. To undo a block, choose **No access** in a selected group or **Use group access** in a group shared with all guests. All-guest access includes existing notes and future edits.

Every group starts **Private**. The label next to Notes shows who can read or edit. If access changes while you write, review that label before choosing **Use current access**. Your draft stays unsent until you choose **Add note**. Its visibility is separate from transcript sharing. Disabling shared history in the project or conversation blocks guest access to notes as well. Disabling posting leaves guests with read access at most. A guest sees groups only in discussions covered by the invitation or its access rules.

If your browser reports that it is offline, keep the group open. As an owner, you can add or edit text and choose **Save on this device**. The draft stays in this browser. Reconnect with the group open, or reopen it online. A guest must be online to edit.

When another writer changes a different note, tome can save your draft against the latest group revision. If the same note or its audience changed, choose **Review draft**. Check the current text and who has access before saving. **Discard** removes the local copy. If the host saved the note but the browser could not remove the draft, check the saved note before discarding the local copy. **Retry** checks the saved note again before sending any pending edit. Clearing site data also deletes unsent drafts. Group settings, moves and removals require a connection.

The list of notes refreshes about every five seconds. Short notes save one revision at a time. If someone changed a group while you were editing, copy your draft, cancel the edit and open the current version before saving. A chat holds up to 12 groups with 100 plain-text notes each. Titles are limited to 96 characters and notes to 10,000. Full database backups include notes. Portable chat exports omit them.

## Edit a document together

Use a live document when people want to write on the same page at the same time. Use a [short note](#share-notes) for an offline draft.

1. In a chat you started, select **Thread sidebar → Open notes**. Choose a group or start a private one. Everyone who can read the group can read its documents.
2. Select **New document**. Enter a title and select **Create document**. Without a group, tome creates a private **Documents** group.
3. Type in **Edit**. Use Markdown for headings, lists and links. Switch to **Read** to see the formatted page.
4. To invite someone, go **Back to notes**. [Invite them to the discussion](#send-an-invitation) as a collaborator. Open **Group settings**, choose **Selected people** and grant **Edit if allowed**. Give reviewers **Can read** instead.
5. Ask the collaborator to open **Shared notes** in the invitation and select the same document. Open the page yourself. The names above the page show who is present. Colored cursors show where others are working.
6. Wait for **Saved** before you close the tab. Undo removes your own change while preserving other people's edits.

### Let the agent help

A document you create starts with **No access** for tome. Anyone allowed to steer this chat can ask the agent to use a document you enable. Text can reach the model provider and appear in the transcript. Changing access later cannot recall earlier replies or copies.

1. Check **Documents and boards** in **Tool access**. A project can restrict the profile's tools.
2. Open the document. Beside **tome**, choose **Can read** for feedback or **Can edit** for changes. These choices restrict document tools to the main agent in this chat. While you change access, editing pauses until the host confirms who can read the document.
3. Ask "In Launch brief, shorten the first sentence. Leave the budget alone." The agent checks the passage before replacing it. If someone has changed that passage, ask the agent to read the current version.

If the same sentence occurs twice, select the one you mean in **Edit**. In a private local chat with document reading enabled, choose **Attach passage**. This adds a reference to your draft. Your message doesn't include the note text. The agent still needs access to read it. You can detach the reference before sending. If someone edits the passage, select it again. Changes outside it can move the reference without breaking it.

For related edits, ask "Change the launch date in the heading and the schedule in one revision." The agent can group up to 100 replacements. If the document changed since the agent read it or a passage no longer matches exactly once, the whole group fails. Ask the agent to read the current version before trying again.

You can also ask "Create a live document called Launch brief in Notes." Open the result in the chat. The new document belongs to a private group and starts with agent editing on. Only the owner can change agent access, rename or delete a document.

To involve [local subagents](tasks.md#assign-a-live-document), choose **Read with subagents** or **Edit with subagents**. Each helper needs a separate assignment for that page. An ordinary assignment gives the helper no document tools. Change back to **Can edit** to withdraw helper access while keeping it for the main agent.

### Recover an unsaved change

If you see **Reconnecting**, keep the tab open. The editor retries automatically. Choose **Retry now** to try again. If access changes or the host can no longer merge the draft, copy **Unsaved draft** before you select **Reload document**. Check the current text and audience before pasting. If you close the editor, reopen the same document in this tab to recover any unsent text. A browser may warn you before leaving. Closing or refreshing the tab can lose unsaved text.

Each group can hold 12 live documents and boards in total. The editor accepts up to 2,097,152 UTF-16 units per document, including guest and offline edits. A Chinese character usually takes one unit. An emoji can take two or more. If an edit cuts through a character, select the whole character and try again. If pasted text contains a null character, the editor rejects that paste and keeps your earlier edits.

For agent edits, the resulting text must also fit in 2 MiB of UTF-8. If a document is too large for the agent to edit, you can still work on it in the editor.

Use **Document options** to rename or delete a document. Deleting a group removes its documents and their edit history. Full host backups include saved documents. A portable chat export omits them.

## Draw together

1. In your chat, open **Thread sidebar → Open notes**. Choose a private group for a new idea. If the group already has readers, they can see the drawing as soon as you create it.
2. Choose **New board**, name it and choose **Create board**. Draw with the pen, add boxes and arrows or place text. Use **Select** to move a mark. Choose **Fit drawing** to see the whole board.
3. To work together, [invite a collaborator](#send-an-invitation). Go **Back to notes** and open **Group settings**. Choose **Selected people**. Give the collaborator **Edit if allowed**, or **Can read** to let them watch. This shares the whole group. Put unrelated work in another group.
4. Ask them to open **Shared notes** and select your board. Choose their name to follow their view. Anyone following you will still see the area you chose yourself. Pan to look around on your own. On a phone, pinch to zoom.
5. Wait for **Saved**. As the owner, you can use **Board options → Download drawing** for an SVG copy. **Clear board** removes every mark for everyone and cannot be undone.

With the drawing focused, press **V** for selection and use **Page Up** and **Page Down** to step through marks. Move a selected mark with the arrow keys. Press **Enter** to edit selected text or **Delete** to erase a mark. Press **0** to fit the drawing, **1** for actual size or **Tab** to leave the drawing.

### Ask tome about a drawing

A board you create starts with agent access off. In **Board options**, choose **Can read** or **Can edit**. People who can steer your chat can ask tome to use enabled boards. Check **Documents and boards** in **Tool access** if you cannot find the tools.

In a private chat on this host you can send a drawing in two ways.

- For a detail, zoom in and choose **Attach view**. Ask “Which arrow crosses the label?” The message tells tome where to look. It can call `read_board` for that region. The region does not limit access to the rest of the board.
- For the whole diagram, type `@` and choose the board. Sending includes a picture and a short list of marks. This needs an image-capable model and permission to read the board without asking. On a large board the picture can omit marks. Attach a closer view to work on those. If attaching the board times out, your message stays in the draft. Retry or choose **Attach view** for a smaller area.

If the board changes before you send, attach it again. If you want tome to start a drawing, try “Create a board in Notes showing the steps from signup to the first order.” A board created by tome starts in a private group with agent editing on. A brief **tome** pointer marks the latest additions or replacements while you have the board open. You can [assign the board to a local subagent](tasks.md#assign-a-live-document) separately.

### When edits overlap

Two people can draw at the same time. If both change the same mark, the first saved edit wins. Check the latest drawing before trying your edit again. Undo applies to your own recent edits while the board is open. It keeps up to 100 steps. Long strokes and large groups of marks can shorten that history. You can undo a large erase in one step. Undo cannot replace a collaborator’s newer version of a mark.

If **Reconnecting** appears, keep the tab open. If you leave the panel, reopen the same board in this tab to retry pending edits. tome checks access again before retrying. A change of audience, a cleared board or a long gap in history can prevent recovery. Reloading or closing the tab can lose unsaved edits.

## Share a widget

To try an interactive file together, open **Share**, choose the participant, and find **Widget** followed by the filename under [extension content](#share-extension-content). Choose **Read** or **Edit as collaborator**. Choose a different grant for each version. A download link alone leaves the widget state private.

In the file preview, choose **Work together**. A shared widget keeps up to 1 MiB of saved JSON per revision. Someone moving their pointer can update their presence without changing the saved value. The guest can choose **Run** beside the matching widget in the discussion. Run only code you trust. Everyone with widget access can see the saved value. In a live session they can also see your name and cursor inside the frame. Up to 32 open tabs can share a live widget at once. A closed tab releases its spot within six seconds. A read-only participant can point and select. Only editors can save. Only the host can [let the agent request widget actions](chat-and-voice.md#use-a-widget-from-chat). Approved edits change the same saved data that collaborators see. **Stop widget** leaves the live session. If access changes, check who can see the widget before reopening it.

## Share extension content

If a save fails because the connection drops, keep the editor open. Your draft stays there so you can retry when the connection returns.

If an extension changes while you are editing, reopen the item and check its current contents before saving again. tome rejects an edit based on an earlier version of the service.

For example, give a teammate permission to update a stock count and download a report.

1. Open **Share**, select the teammate and expand **Files and shared items**.
2. Choose **Read** or **Edit as collaborator** for the count. A viewer can only read. The editor keeps the JSON text as written, including large numeric IDs. The host checks the extension’s field types before saving. If someone saved first, copy your draft and reopen the current version.
3. Choose **Download** for the report. A guest cannot replace the file. Disabling project or conversation downloads also blocks a saved link.
4. Select **Block for this person** to hide an item from that guest even when everyone else can see it. **No individual grant** removes the exception. The guest can then use any permission granted to the discussion.

Every item starts private. If the discussion grants read access and an individual grant allows edits, read access wins. History limits hide all extension items. Posting limits prevent edits. Removing the guest ends access. Disabling the extension hides its items and preserves the grants. Someone who saved a copy can keep it. [Build a shareable item](app-extensions.md#share-a-resource)

Some extensions offer buttons instead of a text editor. For example, **Add one** updates a stock count without exposing the rest of the record for editing. If someone changes the count first, reopen the item to see the new value before trying again.

For a collaborator with **Edit as collaborator**, clear any actions they should not use. Clearing the last action switches the item to **Read**. With a selected list, new actions stay unavailable until you grant them. Choose **Allow all current and future actions** to lift that restriction. A viewer still cannot edit.
