# Answer Discord mentions

**Discord** is an optional host plugin. It lets selected people ask questions in a server channel while tome is running. You choose the bot, channel, allowed people or roles, and reply model. Other people need Discord access to that channel. They do not need a tome account, a workspace invitation or a route to your computer.

The bot connects out to Discord. You can leave phone access and guest links off. You can manage bots from the host or a paired phone with [workspace administration](phone.md#grant-workspace-administration). A bot token is required. Never send the token in chat or put it in a project file.

## Connect a bot

1. [Connect a model](providers-and-auth.md) for replies. The owner of that connection is responsible for its usage.
2. On the host, open **Settings → Plugins**, enable **Discord**, then choose **Open Discord**.
3. Create an application in the [Discord Developer Portal](https://discord.com/developers/applications). In the **Bot** section, get the bot token. See [Discord's bot setup](https://docs.discord.com/developers/quick-start/getting-started) if you need to create or reset a token.
4. Choose **Add bot**. Paste the token into **Bot token** and choose **Connect bot**. Wait for **Online**. The host checks the identity before saving an encrypted token. The settings API never returns the saved token.
5. Choose **Invite to server** and finish in Discord with an account allowed to add the bot. Check that it can view the channel, read message history and send messages. Allow sending in threads if needed. Restrict its channel permissions in Discord. The bot needs no administrator role.
6. Choose **Link channel**. Select a server and a text or announcement channel. After a new invitation, choose **Refresh** if the server is missing.
7. In Discord, enable Developer Mode and copy user IDs or role IDs. Enter at least one ID under **User IDs** or **Role IDs**. Separate multiple IDs with commas or spaces. A matching user **or** role grants access. Leave **Include threads** off unless you want those permissions to extend to threads under this channel.
8. Choose a **Reply model** and confirm **Link channel**. The current model is suggested for a new link. Later changes to your personal model leave this channel's choice intact.

Test in a private channel with a short mention such as “@Lumen Can you suggest three titles for the newsletter?” Select the bot from Discord's mention list. Open **Recent messages** under the channel in tome to see the result. A direct message, an unlisted sender, a webhook, another bot or a message without an explicit bot mention does not start a turn.

## What the bot can see

Everyone who can read the Discord channel can see replies. The allowlist controls who can ask. Discord channel permissions control who can read. A permitted message goes to the selected model with up to six previously delivered exchanges for the same sender, conversation location, provider and model. A thread has its own history. Switching models does not pass old exchanges to the new model.

The agent runs without workspace tools, personal memory, private chats or project files. It receives text, with no file uploads or attachments. It sends one text reply of up to 2,000 characters and suppresses pings and link embeds. The host retains encrypted question and answer text for the newest 100 eligible events per linked channel, including threads. IDs, timestamps, routing settings and delivery states are stored locally with the database.

## Manage access and delivery

- **Edit access** changes who can ask, the thread setting or the reply model. A disconnected model leaves the request unavailable. Choose another connected model explicitly.
- **Bot settings → Pause bot** stops the connection while keeping the token and links. **Resume bot** connects again. Use **Replace token** for a new token from the same Discord application.
- **Unlink** stops new work and removes the channel's local history. **Remove bot** also deletes its token and links. Neither action erases messages already posted in Discord. Remove the bot from the server or reset its token in Discord to end access there.
- Switching the plugin off stops every bot on the host and keeps its settings. A copied or restored workspace keeps bots paused. Review each link before resuming on a new host.
- If the plugin fails to load a saved bot, it disconnects any bots it already opened during that attempt.

After a temporary network interruption, the host asks Discord to resume the same connection. If Discord accepts, tome processes replayed mentions under the current access rules and skips message IDs already recorded. A full restart or an expired session can miss messages. Check **Recent messages** before asking again.

A host supports up to eight bots and one bot per linked channel. Each bot works through messages in order. At most 32 requests can be in progress or queued per bot. A full queue ignores new events. Six recent requests in a minute on the same channel trigger a local limit. Let a busy channel cool down before trying again.

| Status                         | Next step                                                                                                                                                     |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Connection refused             | Check the token, replace it if needed, and reconnect.                                                                                                         |
| Reconnecting                   | Keep the host online. The bot tries to resume automatically.                                                                                                  |
| Channel limit reached          | Wait for traffic to slow down.                                                                                                                                |
| Model unavailable or timed out | Check the selected model and provider connection.                                                                                                             |
| Interrupted before sending     | A turn stopped before sending. Mention the bot again if needed.                                                                                               |
| Delivery refused               | Check channel permissions and that the original message still exists.                                                                                         |
| Check Discord before retrying  | Check Discord before asking again. A send may have reached Discord just before the host or connection stopped. tome does not automatically resend that reply. |

See the [host API](http-api.md#discord-bots) for client integration and the [credential guide](credential-storage.md) for protecting the workspace key.
