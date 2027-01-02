# Extend the tome interface

**Settings → Plugins** has two scopes. [Host plugins](app-extensions.md#turn-host-features-on-or-off) affect everyone using the host. **This device** controls the workspace, conversation views and installed panels in the current browser or desktop profile. These display changes take effect immediately.

You can [ask tome to change its own interface](#change-the-interface-from-chat) across connected devices. For a widget or panel on just one device, [ask for a file](#ask-for-a-new-view) and install it from the file preview. If you already have a trusted tome HTML file, open **Settings → Plugins → Install from file**. The [counter example](#install-a-file-on-this-device) runs locally without credentials. Use **Load workspace module** to change a layout or [combine controls from several trusted files](#combine-workspace-controls).

The switch for an installed view hides it without deleting its saved state. **Remove plugin** deletes a local installation and its state. If this device blocks deletion of the saved data, allow browser storage and try again. Installing a new file under a previously removed ID starts with empty state.

If the browser blocks storage, tome keeps appearance and sidebar changes in the current tab. Reloading can discard those changes. If tome cannot read which views you disabled, it leaves installed views inactive. Allow site storage and reload **Plugins** before you change a view.

## Change the interface from chat

In a private chat on the host, select **This computer → Work on this device → Allow access**. This lets the chat run code with your permissions. Grant it only to a chat you trust. Ask “Add a word count above the message box. Update it as I type.” The chat can [create a plugin](app-extensions.md#manage-plugins-in-a-chat) and apply it without a preview or file import. Ask for a preview first if you want one.

The agent can [build and check a live control](app-extensions.md#check-a-live-control) in one turn. Check **This computer** for the change. **Waiting for agents to finish** means the host has queued it. After **Applied**, open pages load the new controls on the desktop and paired devices. The desktop can report a load or render problem so the same chat can fix the plugin or restore its previous version. Revoking the grant stops future edits and leaves installed plugins active.

For example, the following host plugin adds a counter on Home and in chat. Its `workspace.source` is a self-contained JavaScript module. It receives the [workspace API](#install-a-workspace-module) and exports a default factory.

```js
export default {
	name: "draft-count",
	workspace: {
		apiVersion: 1,
		source: `export default ({ React }) => ({
			AbovePrompt({ draft }) {
				const words = draft.trim().split(/\\s+/).filter(Boolean).length;
				return React.createElement("small", null, words === 1 ? "1 word" : words + " words");
			}
		})`,
	},
};
```

Set `workspace.projectId` to a project’s ID to activate the module only in that project. This controls when the module loads. It grants no isolation. [Trusted modules](security.md#trusted-workspaces-and-session-workers) run with the signed-in browser’s permissions. Use a [sandboxed panel](#offer-a-panel-from-a-host) for isolated content.

The standard workspace accepts direct replacements such as `TitleBar` or `Navigation`. If two plugins replace the same component directly, the last one in the host snapshot wins. A workspace you select on the device takes priority over all direct replacements. Use [parts](#combine-workspace-controls) or `AbovePrompt` to combine contributions across plugins and workspaces.

To hide one plugin’s controls on this device, open **Settings → Plugins → This device** and switch off its **Chat workspace** entry. Its tools, service and panels remain available. If a replacement breaks navigation, open `/settings/extensions` directly. This page skips all workspace modules. **Use standard workspace** on an error screen also turns off active host workspace modules on this device.

## Choose a chat workspace

A device module can declare `export const apiVersion = 1` alongside its default factory. The loader rejects other declared versions. An omitted version uses the current contract. Use [the server SDK](app-extensions.md#version-and-test-a-host-service) for trusted request handlers.

An installed workspace can supply `Home` to change the start screen and `Navigation` to change the surrounding shell, including the sidebar and phone navigation. Keep `children` visible and provide a path back to settings. Open `/settings/extensions` directly to use the standard navigation and switch back. For server-side features, use the [host extension manager](app-extensions.md#try-a-host-tool).

tome starts with the standard workspace. A selector appears under **Settings → Plugins → Chat workspace** when another workspace is available. This is the device default. A [project workspace](#choose-a-workspace-per-project) can override it. When you choose several files, the review shows the last choice. If activation fails while saving, tome restores the previous copy or removes the incomplete installation. Open Home or enter a chat to see it.

Choose **Standard** to switch back. If the selected module fails to load or render, **Reload tome** tries the same module again. **Use standard workspace** resets a project override if the project selected the broken module. If the device default failed, the reset clears that default. The installed file remains available for inspection or removal. Saved messages and pending approvals remain on the host. Send or copy unsent drafts before leaving a chat.

## Choose a workspace per project

A website might need Preview beside the conversation. A writing project might open Notes instead. You can set both up without installing any code.

1. Open **Settings → Layout → Project workspace**. Choose a project. If the list is missing, open or create a project in this profile first. This setting is unavailable when projects are disabled.
2. Choose **Open beside chat**. Select **Preview**, **Files**, **Activity** or **Notes**. The list includes only panels available on this host. Choose **Chat only** to start without a panel. You can still open panels and follow a live preview during a task.
3. To change panel placement or navigation, save a named layout under **Layout**. Pick it under **Saved layout** for this project. Dragging the panel divider in a project with a named layout saves that width for this project alone. Deleting the layout clears its assignments.
4. If another interface is installed, set **Workspace** to its name. **Standard** always uses the built-in interface. **Device default** follows the selection in **Settings → Plugins**.
5. Switch to another project or a personal chat, then come back. On desktop, opening a project conversation applies its starting panel. Closing it keeps it closed in that conversation until you reopen the chat. At phone width, the starting panel steps aside for chat. Widen the window to bring it back. You can still open a panel yourself at any width. **Use device defaults** clears all three project choices.

Project layouts, adjustments and the opening panel follow the project ID across [synced devices](desktop-and-cli.md#sync-across-devices). The choice of a local workspace module stays on its device. Changes leave personal chats, other projects and guests alone. A project choice does not start a process, install an extension, change the model or grant access to files. The panel is independent of the program it displays.

## Install a workspace module

Use **Load workspace module** in **Settings → Plugins → Chat workspace** to change the React interface without rebuilding tome.

1. Choose [studio.mjs](../examples/studio.mjs). Expand **Review code**. A module runs with the signed-in client's permissions. It can read messages, make requests, change the interface and act on your account. Cancel if you do not trust the entire file.
2. If you see **Apply workspace to**, choose a single project or **Device default**. Select **Trust and install**. Open a matching chat and type a draft. Studio adds a character count, a colored rule under the header and compact messages. Home uses the same message input.
3. Choose **Standard** to switch back. **Remove workspace** removes the current device module. Other modules have a **Remove** button with their name. Removing one clears the selection in every project that chose it explicitly. Reinstalling a file under the same name does not reactivate those selections.
4. Opening a file with the same name offers an update. **Keep current assignments** updates every use of the module without adding new ones. Review the replacement even if you only use it in one project. Leave **Plugins** to see the result and reload other tabs to discard the old code.

Try [review.mjs](../examples/review.mjs) on a single project. Open its chat, enter a question and choose **Add checklist**. The button appends review instructions to the draft. Read them before sending. With a reasoning model the module also supplies an effort selector. Open **Settings → Preferences** from that project to see its compact spacing control.

The file and selection stay in this browser's local storage for this host address. Clearing site data removes them. A chat attachment or HTML panel cannot install a module. Use **Install from file** for sandboxed HTML panels.

Use one self-contained ES module up to 256 KiB. Start its name with a lowercase letter and use up to 48 lowercase letters, digits and hyphens before `.mjs`. The default export is a synchronous factory. tome passes its React instance and standard components. Return one or more components or local commands. Use the supplied React instance and bundle any other dependencies into the file. Relative imports have no project directory here.

The [workspace API](../web/src/extensions/workspace-registry.tsx) exposes `version: 1`, `React`, the standard components and `ui`. Reuse `ui.Button`, `ui.Input`, `ui.Textarea`, `ui.Badge`, `ui.Switch`, `ui.Modal` and `ui.PageCard` for controls that follow the current theme. The [Studio example](../examples/studio.mjs) adds a badge beside the draft. A trusted workspace has the same access as the main interface. Use an isolated panel for a small widget that only needs its own data.

Pass `onChatCreated(id)` through to Home and the message input. This lets the shell refresh the conversation list and open the new chat if the user is still on the page that requested it. Forward `onRetry(index)` from the transcript with the index of the stopped reply in the loaded messages. A visible row number can change when older messages load.

When wrapping `MessageInput`, forward `opening` to keep drafts across views. In a chat, `onDraftChange(draft, sending)` reports the pending message with `sending` set to `true` while the next draft is empty. Once the user starts a new draft, the callback reports that draft with `sending` set to `false`. The input ignores callback return values, including promises. On Home, forward the original callback to keep the project picker in sync.

Save this example as `notes.mjs` and install it to change just the message input.

```js
export default function notes({ React, MessageInput }) {
	return {
		MessageInput(props) {
			return React.createElement(MessageInput, { ...props, placeholder: "Write a note…" });
		},
	};
}
```

## Combine workspace controls

Keep one layout and install controls from several files. For example, you can keep Studio's draft counter, ask for citations and see a word count in Files.

1. Open **Settings → Plugins → Chat workspace → Load workspace module**. Choose [reading-tools.mjs](../examples/reading-tools.mjs) and review the code. Select **Add controls only**.
2. If projects are available, choose one or **All workspaces on this device**. Choose **Trust and install**. The controls appear when you leave Plugins.
3. Draft a question and click **Cite sources**. Check the added sentence before sending. Open a text or Markdown file under **Files** to see its word count. For a truncated file the badge counts only the visible excerpt.
4. Return to **Chat workspace** to disable the file or remove it. Opening an updated file with the same name keeps its installation type and enabled state. Select **Keep current assignments** to preserve its scope. To switch between a layout and controls, remove the old installation first. If another tab changes the file during review, open it again.

A module in this mode can supply `parts`, `commands`, `AbovePrompt`, [`inputHandlers`](#suggest-text-and-prepare-files), `messages` or `translations`. Layout components and direct control overrides belong to the primary workspace. For example, this file adds a button to the draft and a label after the selected model.

```js
export default function references({ React, ui }) {
	return {
		parts: [
			{
				slot: "PromptActions",
				render({ disabled, insertText }) {
					return React.createElement(
						ui.Button,
						{
							type: "button",
							size: "sm",
							disabled,
							onClick: () => insertText("Include references."),
						},
						"Ask for references",
					);
				},
			},
			{ slot: "ModelPicker", render: () => React.createElement("small", null, "Research") },
		],
	};
}
```

Each entry in `parts` has a case-sensitive `slot`, a React component called `render` and an optional finite number `order` (default 0). The [place definitions](../web/src/extensions/workspace-parts.tsx) include these locations for extra content.

| Location                                       | Values available to the component                                                          |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `Sidebar`, `Home`                              | `navigate(path)`                                                                           |
| `ChatHeader`                                   | `channelId` and `navigate(path)`                                                           |
| `AbovePrompt`, `PromptActions`, `PromptFooter` | [Draft text, editing actions and file uploads](#edit-a-draft)                              |
| `PanelHeader`, `PanelActions`                  | `channelId`, `active`, available `panels` and `show(id)`                                   |
| `Steps`                                        | `channelId`, `replyId` and `active`                                                        |
| `Queue`                                        | `channelId`, `message`, `delivery` (steer or followUp) and `status` (queued or unanswered) |
| `Subagents`                                    | `channelId`, child `runs` and `openThread(id)` when available                              |
| `DeviceAccess`                                 | Connection and pairing flags, device counts and guest access status                        |
| `Share`                                        | `channelId`, `memberCount` and `onlineCount`                                               |

The [individual controls](#replace-one-control), `Message`, `ToolCall` and `Spinner` also accept parts. Include `replace: true` to take the control's place. Render `children` to keep its original behavior. For example, Reading Tools wraps `FilePreview` and leaves the editor alone. Other parts follow that control and receive its data without its children. A custom layout can keep a location available by rendering its standard view or by calling `React.createElement(WorkspaceOutlet, { slot, value })` with the factory's `WorkspaceOutlet` and the values for that location.

Lower order numbers come first. Ties use the primary workspace first, then filenames in alphabetical order, then file declaration order. Only the first replacement at a location runs. If it throws during rendering, tome tries the next replacement or restores the original control. A failed part leaves its siblings available. Open **Manage plugins** to disable a broken module. This recovery page skips the custom interface.

Each file runs as trusted JavaScript. A project assignment selects where to load it. The file still has your signed-in access. Disabling controls removes their views, commands and input handlers from open tabs. Reload to clear code that ran outside React. See [what trusted modules can access](security.md).

## Edit a draft

Use `AbovePrompt` for content above the text field, `PromptActions` for a row of buttons below it, and `PromptFooter` for content below the toolbar. Each receives the same draft on Home and in chat. The extension can suggest text without sending it.

- Read `draft`, `busy`, `disabled`, and `channelId`. On Home, `channelId` is null.
- Call `insertText(text)` to replace the selection or insert at the caret. Use `replaceDraft(text)` to change the whole field. Both actions focus the editor. They ignore a disabled field or a draft that has changed since the control rendered.
- Check for `attachFiles` before showing file controls. The function is absent when attachments are off. Pass a `FileList` or up to six `File` objects in an array. Wait for the upload to finish before adding more. The built-in input shows uploaded files and any errors. Disable the control while `disabled` or `uploading` is true.

## Suggest text and prepare files

A [workspace input handler](../web/src/extensions/workspace-input.ts) works on Home and in a chat. Try typing `#sum` or attaching a plain text `.note` file with this module enabled. You can edit the inserted text or remove the converted attachment before sending.

```js
export default function () {
	return {
		inputHandlers: [
			{
				kind: "suggest",
				trigger: "#",
				suggest({ query }) {
					const actions = ["Summarize the notes", "Compare the drafts"];
					return actions
						.filter((title) => title.toLowerCase().startsWith(query.toLowerCase()))
						.map((title) => ({ title, text: title + ". ", detail: "Notes" }));
				},
			},
			{
				kind: "file",
				extensions: ["note"],
				prepare({ file }) {
					return new File([file], file.name + ".txt", { type: "text/plain" });
				},
			},
		],
	};
}
```

Each handler receives `agentId`, `profileId`, `channelId` and an abort `signal`. On Home, `channelId` is null. Return a value or a promise. Pass the signal into asynchronous work so it stops when the scope changes.

- Use one of `! # $ % & * + : = ? ^ ~` at the start of a word. Slash commands and `@` mentions keep their own menus. `query` contains the text after the trigger. Matching sources run independently. Up to 12 results appear as they arrive. Selecting one replaces the word with its exact `text`, even if it starts with `/`. It does not send the draft. Moving the caret or changing the query cancels previous results.
- Use extensions without a dot. The first matching file handler prepares the upload, checking the primary workspace first and then enabled control files in name order. Matching ignores case. Return one `File`. If conversion fails, tome displays the error and skips that file. Switching drafts or disabling the handler cancels unfinished conversions. Files without a handler and uploads already in progress finish in their original draft. Trusted modules can see the contents of files they handle.

## Translate a workspace control

A workspace module can register a source catalog, additional translations or both. Its messages belong to a namespace. In this example two devices can show the same notice in different languages.

```js
export default function ({ React, defineMessages, useMessage }) {
	const files = defineMessages("review.files", {
		language: "en",
		messages: { ready: "Review {file}" },
	});
	return {
		messages: [files],
		translations: [{ namespace: files.namespace, language: "fr", messages: { ready: "Vérifier {file}" } }],
		AbovePrompt() {
			const notice = files.reference("ready", { file: "README.md" });
			return React.createElement("span", null, useMessage(notice));
		},
	};
}
```

You can move the `translations` array to a separate control module. The workspace collects definitions before installing translations. Key names and placeholders must match the source. To replace an existing translation, supply `override: true`. When a module is disabled, its definitions and translations leave the workspace. A bad contribution shows the module name and leaves other controls available.

Use `useMessage(notice)` for a registered catalog. For labels private to a control, request `useMessages` in the module factory and call `useMessages(catalog).text("ready", { file: "README.md" })` inside the component. Both follow the language on that device.

`useLanguage()` returns the selected `language`, formatting `locale` and reading `direction`. Use `dir="auto"` for user text and `dir="ltr"` for code, paths and commands. The [message registry](../../../packages/kit/README.md#contribute-messages-from-another-module) can carry the same message references outside the workspace.

With the system language selected, the workspace chooses a catalog in a compatible script. A request for `zh-Hant-MO` uses `zh-Hant` messages and keeps `zh-Hant-MO` formatting. When no script matches, the workspace tries the base language before the next preference. For example, `ar-Latn` uses the `ar` catalog, its number formatting and right-to-left layout. With no matching language the workspace uses English and left-to-right layout. A missing key within the selected catalog falls back to its source text when no compatible parent supplies it.

Use the [translation checker](local-verification.md#check-translations) to review edits to built-in catalogs. For a separate workspace module, compare the module’s own message books with `inspectTranslations` from `@tome/kit/messages`. Keep the original references in saved events so each reader can change languages.

## Replace one control

The [workspace types](../web/src/extensions/workspace-context.ts) describe the inputs. Return just the keys you need. Each control below receives the built-in React element as `children`. Render it once to keep the usual behavior, or return your own accessible control. Return `children` for inputs your module does not handle.

```js
export const apiVersion = 1;

export default function writing({ React, ui }) {
	return {
		Setting({ field, value, saving, onChange, children }) {
			if (field !== "conversationView") return children;
			return React.createElement(
				ui.Button,
				{
					type: "button",
					disabled: saving,
					"aria-pressed": value,
					onClick: () => onChange(!value),
				},
				"Compact spacing",
			);
		},
	};
}
```

| Key                                | Inputs and behavior                                                                                                                                                                                                                              |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Setting`                          | A single `field` with its translated `label`, current `value`, `saving` flag and `onChange(value)`. See the field list below.                                                                                                                    |
| `SettingsMenu`, `SettingsSection`  | The settings navigation or selected page. Both receive `tab`, `data` and `navigate(path)`. The Plugins recovery page always uses the built-in workspace.                                                                                         |
| `SettingsRow`                      | One row, with `label`, `open()` and any `destination`, `value`, `active` or `expanded` state. Use the destination ID for links instead of matching translated text.                                                                              |
| `TomeMenu`, `ThreadMenu`           | The sidebar menu has `navigate(path)`. A thread menu has `channel` and the ready-to-render `actions.settings`, `pin`, `archive` and `remove`. Archive is absent while busy. Reuse these elements to preserve keyboard use and confirmation.      |
| `ProfilePicker`, `ProjectPicker`   | The profile picker has `active`, `profiles` and `select(id)`. The project picker has `projects`, the optional `project`, `disabled`, `unavailable` and `select(project)`. Call `select()` to clear the project.                                  |
| `ModelPicker`, `ThinkingLevelMenu` | The model picker receives the catalogue, current selection, `onChange({ provider, modelId, thinkingLevel })` and `onManageProviders()`. Preserve its optional `triggerRef`. The effort menu has `level`, supported `levels` and `choose(level)`. |
| `CommandPalette`                   | Global search receives the active profile ID, project and chat lists, current path and callbacks for closing, navigation, a new chat and shortcuts.                                                                                              |
| `CommandMenu`                      | The message input supplies `id`, `label`, `items`, `selected`, `onSelect(index)` and `onChoose(item)`. Preserve the listbox ID and keyboard selection.                                                                                           |
| `ThreadSidebar`                    | The thread details panel receives `detail`, `catalogue`, `changes`, `select(tab)`, `navigate(path)` and `close()`.                                                                                                                               |
| `ReplyStatus`                      | `phase` is `waiting`, `thinking`, `summary` or `finished`. `seconds` measures the current wait. The summary itself stays in the transcript.                                                                                                      |
| `TitleBar`                         | The conversation header receives `channelId`, `title`, `phone` and `navigate(path)`.                                                                                                                                                             |
| `PhoneNavigation`                  | The mobile menu supplies `items` with IDs, labels, active flags and click handlers, plus `close()`.                                                                                                                                              |
| `FilePreview`                      | The Files viewer receives `channelId`, `path`, preview `content` and `truncated`.                                                                                                                                                                |

Text fields are `userName` and `defaultWorkspaceDir`. The `conversationView` and `askFirst` switches use booleans. The appearance fields `language`, `wallpaper`, `mode`, `font`, `bubbles`, `textSize`, `readingWidth`, `chatActivity`, `motion` and `sound` supply `choices`. The `chatActivity` choice follows the user’s [sync preference](desktop-and-cli.md#sync-across-devices). Its values are `Standard`, `Compact`, `Summaries` and `Expanded`. A palette or appearance proposal cannot change it. The built-in wallpaper control covers Black (`Plain`) and Nocturne. Photo uploads stay separate. The `chatVisibility` and `chatBlur` sliders supply `min`, `max` and `disabled`. Pass an integer within those bounds. A custom field saves through the usual handler, so a workspace-wide setting still applies across projects.

Call the factory's `useWorkspaceInfo()` hook inside your component to read `workspaceId`, `profileId`, `projectId` and `channelId`. Standard has an empty workspace ID. A personal chat has a null project ID and Home has a null channel ID. Module code can run anywhere the module is selected. Project assignment controls presentation only. It never limits the privileges of trusted JavaScript.

## Add local commands and chat views

A trusted module can define a local command that applies your own colors. Save this as `accent.mjs`, load the module and run `/accent` in chat. Use `/theme` to adjust the colors or reset them.

```js
export default function accent() {
	return {
		commands: [
			{
				slug: "accent",
				title: "Use my accent colors",
				run({ applyTheme }) {
					applyTheme({ name: "My colors", light: "#135483", dark: "#92d7fa" });
				},
			},
		],
	};
}
```

A [workspace](../web/src/extensions/workspace-context.ts) can return these optional entries. For a wrapper, render `children` to keep the standard details, actions and accessibility controls.

| Entry         | What it receives                                                                                                               |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `Message`     | `author` (user or assistant), `text`, `streaming`, `children`                                                                  |
| `ToolCall`    | `tool`, its `steps` and `children` for each tool row, including a nested call                                                  |
| `Spinner`     | `retrying` and `children` for the waiting indicator                                                                            |
| `AbovePrompt` | [Draft text, editing actions and file uploads](#edit-a-draft)                                                                  |
| `Backdrop`    | `surface` (home or chat), optional `path`, `busy` and `replyId`. The layer is decorative. Honor reduced motion.                |
| `commands`    | An array of `{ slug, title, run }`. The client calls `run({ args, channelId, busy, applyTheme })` locally, even during a turn. |

Commands use up to 48 lowercase letters, digits and hyphens, starting with a letter. Use a distinct slug for each. Built-in actions and saved skills take precedence. For duplicate local slugs the primary workspace wins, followed by enabled controls in filename order. Selecting a local command sends no chat message. Trusted code can still make its own network requests.

In a component, call the factory’s `useDeviceTheme()` hook to get `resolvedTheme` and `applyTheme`. Pass a [theme object](desktop-and-cli.md#customize-the-desktop-theme) to `applyTheme` to save a theme. It follows the device’s [sync setting](desktop-and-cli.md#sync-across-devices). Call the returned function to restore the previous settings. To share just the colors or motion, distribute a JSON theme.

### React to a reply

One backdrop spans the workspace. Use `path` to distinguish views such as `/projects` and `/settings/appearance`. Existing modules receive `surface: "chat"` outside Home. tome applies workspace visibility and blur to the decorative layer. Release timers, animation frames and graphics resources on unmount. A chat backdrop receives `busy` while a turn runs and a new `replyId` after a successful text reply. Use it as a React key for a short animation. Opening a stored conversation does not emit an old completion. Home supplies `surface: "home"`. Keep the center clear for text. Use CSS under `@media (prefers-reduced-motion: no-preference)` for decorative movement. A custom layout can pass `busy` and `replyId` through to the supplied `Layout`.

The JSON theme format changes display settings only. Use a reviewed module to draw a new scene. For example, this module changes the edge light during a request.

```js
export default function edge({ React }) {
	return {
		Backdrop({ surface, busy }) {
			if (surface !== "chat") return null;
			const color = busy ? "#6470ed38" : "#7be2c221";
			return React.createElement("div", {
				style: { height: "100%", background: `radial-gradient(circle at 100% 72%, ${color}, transparent 36%)` },
			});
		},
	};
}
```

## Build a chat workspace

To ship a workspace with the app for all devices, create `web/src/extensions/workspaces/compact.tsx` with this content.

```tsx
import { ChatTranscript } from "../../../../plugins/chat/web/chat-transcript";
import type { WorkspaceExtension } from "../workspace-registry";

export default {
	Transcript: (props) => <ChatTranscript {...props} compactSpacing />,
} satisfies WorkspaceExtension;
```

Run `npm run build` at the tome root. Reload the app and choose **Compact** from **Chat workspace**. Use lowercase filenames with hyphens. The [workspace registry](../web/src/extensions/workspace-registry.tsx) derives names from these files at build time and loads the selected component when you open a matching page. Missing components use the standard implementations.

| Component      | What it receives                                                                                                          | What to preserve                                                                                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Home`         | [Home properties](../plugins/home/web/home-page.tsx), including the selected `activeAgentId`, catalogue and send callback | Pass the properties through to the supplied `Home` to retain project selection, widgets and sending.                                                               |
| `Navigation`   | The same properties as [Desktop](../plugins/workspace/web/desktop.tsx), including children and navigation callbacks       | Render the active page and keep a route back to Settings. The Studio example wraps the supplied shell.                                                             |
| `MessageInput` | The [message input props](../plugins/chat/web/message-input.tsx) on Home and in chat                                      | Submit through `onSend`, honor disabled and read-only states, and keep Stop accessible during work.                                                                |
| `Transcript`   | Saved messages, live updates, pending count, subagents and [message actions](../plugins/chat/web/chat-transcript.tsx)     | Show progress and completed results. The app renders approval cards separately.                                                                                    |
| `Layout`       | Four React nodes named `header`, `transcript`, `messageInput` and `pane`                                                  | Render all four exactly once. The message input slot also carries the approval tray and errors. Allow the transcript and the open pane to scroll on small screens. |

The picker lists a bundled `compact.tsx` as **Compact** and an installed `compact.mjs` as **Compact (installed)**. The `local:` prefix is reserved for installed workspaces. Review bundled workspace code as application code. To retire a bundled component, remove its source file and rebuild. Devices with an unavailable selection fall back to Standard.

## Choose how tool results appear

Open **Settings → Plugins → Conversation views**. **File changes** adds diffs, command exit codes and a shortcut above the prompt for changed files. Its `/changes` tab shows saved edits and writes. Commands remain in chat and Activity. Turn it off to use the regular tool rows and turn it back on to recover the recorded diffs. The switch affects this device. Change access to a tool under **Tool access**.

A tool with a workspace pane shows **Open** beside its result. On desktop, resize the pane with the divider. On phones, close the pane with the top-right button or swipe right from the left edge. Only views with matching calls appear as workspace tabs and chat commands.

## Try the Word Count extension

[Word Count](../examples/word-count.mjs) is a complete trusted host module. It adds a tool, a panel for pasting a draft, a result card and a conversation pane for comparing drafts. After building tome, stop any host using the same data directory. From the project root run

```sh
npm exec --no -- tome --extension "$PWD/apps/workspace/examples/word-count.mjs" --watch-extensions
```

1. Open **Panels → Word counter** and paste a sentence. This calculation runs in the panel. Pin it in **Settings → Layout**.
2. Enable `count_words` for the agent. Ask it to use the tool on a short draft and then a revision.
3. Choose **Open Word counts** in the chat or type `/view-words`. Each result shows the count. The bars compare each draft to the longest one in this chat.
4. Restart without the flag to unload the module. The recorded tool rows remain. Loading it again restores the views. During development, save changes to the watched file to reload it. A malformed registration leaves the previous version available.

## Add views to a trusted tool

A [versioned bundle](app-extensions.md#publish-a-versioned-bundle) can update the tool, panel, result card and service in one operation. A [restore](app-extensions.md#restore-an-extension) refreshes these same views. The interface reads [one snapshot](http-api.md#extension-views) after a change and when it reconnects. Keep view IDs stable to preserve panel links and local settings. Save widget state before a refresh. Removing a view leaves its chat history intact.

Export an [`AgentExtension`](../src/extensions/agent-extension.ts) from a trusted module. Start with the [Node extension guide](connections-and-skills.md#extend-an-agent-in-node). In TypeScript, use `satisfies AgentExtension` on the exported object. A module can supply either or both optional properties.

| Property   | What it adds                                                                                                                                                                   |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ui`       | One [UI definition](#offer-a-panel-from-a-host) for a navigation panel, Home widget or settings. Its ID must be unique among host UI definitions.                              |
| `toolView` | One binding with `id`, `name`, `tool` and an HTML string for `card`, `pane` or both. Name a tool registered by the same module. Use a unique view ID. tome reserves `changes`. |

Each HTML string may contain up to 262,144 characters. The same ID and display name rules as a device installation apply. The chat command is `/view-<id>` for a pane. A trusted module runs in the server process, so keep it outside agent-writable folders. An HTML file installed on a device cannot register a tool or subscribe to calls.

Return a small JSON display value in the tool result, such as `details: { view: { words: 4 } }`. The isolated frame reads `window.tome.calls`. A card gets its single call. A session pane gets the matching calls loaded for that conversation in order. Each entry contains `status` and `value`. The value is `null` until the tool supplies it. Never include credentials or other private fields. Treat display text as untrusted and render it with `textContent`.

The frame receives `theme`, `accent` and `view` (`card` or `session`). It has no saved-state API. The app recreates it when its display data changes. Keep actions, approvals and errors in the host interface. The original tool row remains expandable.

## Customize by chat

To try the built-in 3D scene, ask “Use Nocturne with gentle drift.” An appearance proposal can set `theme` to `dark`, `wallpaper` to `Nocturne` and `motion` to `Drift`. To restore Black, use `wallpaper: "Plain"`. [Check the theme fields](desktop-and-cli.md#customize-the-desktop-theme).

Ask “Give the sky a deep teal color and the horizon a soft mint glow. Move Files first.” An agent with the `propose_appearance` tool can offer a settings card. Its swatch shows the proposed wallpaper without changing your current one.

- Choose **Apply** to save the settings immediately. [Synced devices](desktop-and-cli.md#sync-across-devices) follow the change.
- To try them first, choose **Preview changes**. Check the sample conversation and navigation order, then choose **Keep changes** to save. Other devices do not see the preview. **Cancel** or Escape leaves your settings as they were.
- Choose **Undo** on the same card before leaving the chat or reloading. After a reload, change the settings manually or load a saved layout.

Undo also restores pins when the project uses a saved layout. Other project choices, such as its opening panel, stay as you last set them. Changing the pinned order or number afterward removes Undo for that proposal.

Try “Use a dark gradient background with a navy sky, a pink horizon and gentle drift. Show both speakers in bubbles and use a serif font.” Try “Keep the wallpaper at half strength in chat and blur it by 4 pixels.” Both controls also work with a trusted workspace’s `Backdrop`. Zero visibility unmounts the chat backdrop, so release any animation loops and graphics resources during cleanup. You can also request custom accent colors for light and dark mode, a reply chime, text size, reading width or the order of built-in destinations. Choosing an accent replaces an imported palette. To supply a personal photo, open **Settings → Appearance**. To remove this tool from one agent, use **Tool access**. To omit the entire group at startup, use `--without appearance`.

### Ask for a new view

Try “Build me a Home widget that keeps a short reading list. Send it here as a tome extension.” An agent with file writing and sharing enabled can send a self-contained HTML file. Open its preview. Scripts stay off during preview. Inspect the file and choose **Review installation**. Choose **Install on this device** only if you trust it. Manage it under **Settings → Plugins**. Another device needs its own installation.

A widget runs in an isolated frame with its own saved state. It cannot grant the agent new permissions. Only the owner should change tool access, credentials, trusted host modules and approval policy. You can ask for a reading list without handing the widget access to your files.

## Send a widget to a chat

Use a UTF-8 HTML file with a [view header](#install-a-file-on-this-device) on the first line. Include `"widget"` in `views`. Keep the whole file within 256 KiB. Ask the agent to share the file with `send_file`. To add a version, send another file with the same widget ID in the same chat. Changing the ID starts a separate collection.

Open [the widget preview](chat.md#use-a-widget-from-chat) to run it on demand. This option applies to eligible files the agent shares after the widget history migration. An uploaded file or a plain HTML document opens in the static viewer. If you install a copy on Home, that copy stores its data separately on the current device.

The widget can call `await window.tome.save(value)`. Wait for `true` before you confirm the save. A conflict returns `false`. Stop editing until the user reloads the current value. Each chat widget can save up to 1 MiB of UTF-8 JSON. The workspace retains the last 32 revisions per file. A copy installed on this device uses a separate limit of 16,384 UTF-16 units. Put independent inputs in separate object fields so that two windows can save their edits together. A list is a single field. After a merge, choose **Reload** to see the other window’s changes. Each new file starts with empty state unless the owner copies earlier data. Check the shape of saved values before using them.

### Live widget events

[Work together](sharing.md#share-a-widget) adds `watch` and `setPresence` to the widget. The same file can run by itself. Check for the methods before using them.

```js
if (tome.watch) {
	const stop = tome.watch(({ state, revision, people, self }) => {
		document.querySelector("output").textContent = state.choice ?? "Choose a seat";
		document.querySelector("button").disabled = self.access !== "edit";
	});
	tome.setPresence({ selection: "window", data: { row: 4 } });
	addEventListener("pagehide", stop, { once: true });
}
```

The callback receives the current value and updates when the value or the other participants change. Each person has an `id`, `name`, `access` and `presence`. Cursor coordinates are fractions of the frame width and height. Treat values from other people as untrusted. `selection` holds up to 128 characters. `data` must fit in 4 KiB of UTF-8 JSON. Pointer and presence updates keep the current state object until its revision changes. Use `tome.setPresence()` to clear the selection and data. Use `tome.save` for durable changes. A guest cannot offer a draft to the owner.

### Suggest a follow-up from a widget

A running chat widget can offer a short message to its owner in a writable chat.

```js
document.querySelector("#suggest").addEventListener("click", () => {
	window.tome.offerDraft?.("Compare the annual price for eight seats.");
});
```

Use plain text of at most 2,000 UTF-16 code units. The workspace rejects blank suggestions, control characters and invisible formatting. It normalizes line breaks and expands tabs. It shows one suggestion at a time outside the widget and accepts at most one per second. Dismissing a suggestion silences the running widget. The widget receives no access to the draft and no indication of whether the owner accepted it. Installed Home widgets and static previews have no draft method.

### Read a local file in a widget

To calculate a total or inspect a large file on the current device, offer a labeled file input in the widget. Selecting a file there does not attach it to the chat. For example, show the last 16 bytes of a file in a `<pre>` element.

```html
<label>Choose a file <input type="file"></label>
<pre></pre>
<script>
	document.querySelector("input").onchange = async (event) => {
		const file = event.target.files[0];
		const bytes = file && await file.slice(-16).arrayBuffer();
		if (event.target.files[0] !== file) return;
		document.querySelector("pre").textContent = bytes ? new Uint8Array(bytes).join(" ") : "";
	};
</script>
```

For a longer calculation, read successive slices and update progress between them. Keep the selected file and its contents in the frame. Values sent through saved state, presence, actions or errors can reach other people. Ask for the file again when the widget restarts.

### Offer a download

Call `tome.offerDownload(name, data)` from a running chat widget. The workspace asks the owner before it starts a local download. Guests and installed Home widgets do not have this method.

Pass a JSON value with a `.json` name to let the owner read the entire export before saving. The serialized value can contain up to 16,384 UTF-16 units. Bidirectional overrides are rejected.

```js
const accepted = await tome.offerDownload?.("seats.json", { seats: tome.state.seats ?? 0 });
```

For a file, pass a `Blob` or `File`. The owner sees the requested name and size. The bytes stay on this device. The browser receives the file as `application/octet-stream`. The workspace ignores any name or media type inside the object.

```js
const seats = new Blob(["seat,position\n1,window\n"]);
const accepted = await tome.offerDownload?.("seats.csv", seats);
```

Use a base name of up to 64 ASCII letters, digits, spaces, underscores or hyphens. Start with a letter or digit. Avoid device names such as `CON`. Use one lowercase extension. For files the [accepted extensions](../plugins/attachments/web/widget-download.ts) are `txt`, `csv`, `tsv`, `md`, `pdf`, `png`, `jpg`, `jpeg`, `webp`, `gif`, `docx`, `xlsx`, `pptx`, `ods`, `odt`, `zip`, `wav`, `mp3`, `mp4`, `webm` and `bin`.

Only one download can be pending. Dismissing it silences download requests until the widget runs again. A `true` result means the owner requested a browser download. The browser controls where it goes and whether it finishes.

### Register an action for the agent

A running widget can offer a named operation. The handler stays in the isolated frame. The [owner chooses which widget to enable](chat.md#use-a-widget-from-chat) and reviews each request outside it.

```js
const remove = tome.registerAction?.("set_seats", { input: "number", output: "boolean" }, async (seats) => {
	if (!Number.isInteger(seats) || seats < 1 || seats > 20) return false;
	return tome.save({ ...tome.state, seats });
});
if (remove) addEventListener("pagehide", remove, { once: true });
```

Register up to eight distinct names matching `[a-z][a-z0-9_]{0,47}`. Each input and output is a single `string`, `number`, `boolean` or `null`. Use finite numbers and strings of up to 2,048 UTF-16 units without NUL or bidirectional overrides. Validate the meaning of the input in your handler. Return the declared value or a promise for it. Changing the registered actions turns access off until the owner enables it again. Guests and installed Home widgets have neither method.

The agent calls `widget_action({})` to get the enabled widgets in this conversation, with a temporary `widget` ID, filename and action definitions. It can then call `widget_action({ request: { widget, name: "set_seats", value: 3 } })`. Successful calls return `{ "name": "set_seats", "value": true }` or another declared result. The request expires after a minute. A failed or interrupted request can leave saved changes if the handler already ran. Check the current state before asking again.

### Inspect or edit an enabled chat widget

The same `widget_action` tool works even if the widget has no named handlers. The owner sees the exact request or proposed result outside the frame. Each approval applies to that request alone.

| Request after listing widgets                                          | Result after approval                                                                              |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `{ widget, read: "source" }`                                           | A page of the original HTML, including scripts.                                                    |
| `{ widget, read: "state" }`                                            | A page of saved JSON and the current `revision`.                                                   |
| `{ widget, read: "display" }`                                          | Frame width, height, visibility and up to four recent error messages of up to 160 characters each. |
| `{ widget, revision, edits: JSON.stringify([["set", ["seats"], 3]]) }` | The revision after applying the reviewed changes as one save.                                      |

Source and state pages contain `offset` and `text` with at most 8,192 UTF-16 units. When a page includes `next`, pass that number as the next `offset` and repeat the returned `revision` for saved state. Join the text before parsing the JSON. Fetch the latest state again if the revision changes.

Send one to 64 changes as a JSON string of at most 4,096 characters. Use `["set", path, value]`, `["remove", path]` for an object member or `["splice", path, start, count, replacement]` for text or an array. Use string keys and numeric array indexes in `path`. The result must fit within 1 MiB. A conflicting save, expired review or changed audience prevents the entire change. Treat widget text and errors as data from the widget.

## Arrange the workspace

1. Open **Settings → Layout**. Choose **Left**, **Right**, **Above** or **Below** to position the desktop workspace panel relative to chat. Choose a destination to pin it. The arrows move each item. **Unpin** moves it to **More**. You can pin an individual extension panel.
2. Under **Home widgets**, move your most useful widget to the top. Only enabled widgets appear here.
3. In a chat, choose **Preview** on a document. Use **More panels** to move the panel without leaving chat. Drag the divider or focus it and use the arrow keys. The panel keeps its preferred width and height separately. Escape closes the preview.
4. Return to Layout. Give this arrangement a name and choose **Save layout**. Use the same name to replace it. **Reset layout** restores the default destinations, widget order, panel position, dimensions and split proportion. **Apply** restores the same choices from a saved layout. Resetting keeps your saved layouts.

On a phone, **Open navigation** reveals the thread list and the first three pinned items. Pending approvals can take a slot. **More** opens the remaining destinations. **Settings** stays at the bottom of the drawer. A document fills the chat area. Swipe right from the left edge to return.

Named layouts are part of [interface sync](desktop-and-cli.md#sync-across-devices). Installing, hiding and removing views use separate per-extension records so two open tabs can install different panels together. Themes, wallpaper, installed files and panel data are independent of the named layout. Disabling a panel hides its navigation entry. Custom panels run inside the built-in navigation. An installed workspace can replace the shell. Changing native menus requires rebuilding the desktop app.

## Install a file on this device

Save the following as `counter.html` and choose **Install from file**. The counter appears on Home and in Panels. Click it in one view, then open the other to see the same count.

```html
<!-- tome {"id":"counter","name":"Counter","views":["panel","widget"]} -->
<button type="button"></button>
<output role="status"></output>
<script>
  const { state, save } = window.tome
  const button = document.querySelector("button")
  const output = document.querySelector("output")
  let count = state.count ?? 0
  button.textContent = "Count " + count
  button.onclick = async () => {
    button.disabled = true
    try {
      const next = count + 1
      if (await save({ count: next })) {
        count = next
        button.textContent = "Count " + count
        output.textContent = ""
      } else {
        output.textContent = "Could not save. Try again."
      }
    } finally {
      button.disabled = false
    }
  }
</script>
```

The example waits for `save` to confirm the change before showing a new count. If storage is full, the previous count stays visible and you can retry.

Keep the JSON header on the first line. Use an ID of up to 64 characters beginning with a lowercase letter. The other characters can be lowercase letters, digits or hyphens. Give it a name of 1–64 characters. List each view once. Include the styles and scripts in the same file. The file picker accepts up to 1 MiB and the HTML after the header can contain up to 262,144 characters.

| View       | Where it appears                                                 |
| ---------- | ---------------------------------------------------------------- |
| `panel`    | A full page selected in Panels or by name in the command palette |
| `widget`   | On Home, after ongoing work and before recent chats              |
| `settings` | Inside **Configure** on the extension card                       |

Widgets and settings fit their content up to 320 pixels high and scroll beyond that. Use a panel for longer tasks. The app hides the Panels shortcut when there are no active panels.

## Use the view API

Each view gets its own document. Read these values from `window.tome` when the view opens.

| Member        | Meaning                                                                                |
| ------------- | -------------------------------------------------------------------------------------- |
| `view`        | One of the three view names above                                                      |
| `theme`       | The resolved `light` or `dark` theme                                                   |
| `accent`      | The accent color, also available as CSS `var(--accent)`                                |
| `state`       | The last saved value for the installed extension or the open chat file, initially `{}` |
| `save(value)` | Replaces the saved value for this extension. Use up to 16,384 characters of JSON.      |

Save changes as they happen. A theme change updates `tome.theme`, `tome.accent`, and the frame colors in place. A host update can recreate a view. For valid input, `save` returns a promise that resolves to `true` on success or `false` on failure. A value that cannot be serialized or exceeds the size limit throws before a write. Invalid or oversized values leave the previous save intact. If device storage refuses a write, `tome.state` returns to its last saved value unless a newer edit is pending. A successful save clears the warning. The app loads saved data when opening a view. Simultaneous views do not synchronize edits. Device and host extensions have separate storage even when their IDs match. Browser storage belongs to the current site and profile. Clearing it erases local installations and preferences. Workspace backups omit them.

Install only code you trust. Panels, widgets and settings run JavaScript in a sandboxed frame. A view can display arbitrary controls and consume resources. These three views receive the context above. They have no access to chat history, credentials, host commands or tool calls. Use [agent extensions](connections-and-skills.md#extend-an-agent-in-node) for model tools and jobs.

## Offer a panel from a host

After `npm run build`, save this as `panels.mjs` in the repository root beside [counter.html](#install-a-file-on-this-device). Run `node panels.mjs` with the usual tome host stopped. Signed-in devices can see the counter. Each device keeps its own count.

```js
import { readFile } from "node:fs/promises";
import { parseUiExtensionFile } from "@tome/shared";
import { createTomeServer } from "@tome/server";

const counter = parseUiExtensionFile(await readFile("counter.html", "utf8"));
const host = await createTomeServer({ uiExtensions: [counter] });
console.log(host.url);
```

The host accepts a list of `UiExtension` objects, each with `id`, `name`, `views` and `html`. Call `host.reloadUiExtensions(nextList)` with the complete replacement list after editing your files. Duplicate IDs or malformed entries throw and leave the previous list active. An empty list withdraws the host views. Supply the definitions each time you start the server. Devices can turn them off individually.

Use [Appearance](desktop-and-cli.md#customize-the-desktop-theme) to change wallpaper, colors or reading preferences. A trusted workspace can replace navigation. Changes to the native window require an app build.

## Move a panel or group

On desktop, open a workspace panel beside a chat. Use **Split right** or **Split below** to open another view. Select a different view in a panel to swap it with one already open. The divider accepts dragging or arrow keys.

Drag the dotted handle onto an arrow above, below, left or right of another panel. The striped handle on the first panel of a nested group moves the whole group, preserving its internal arrangement. A group cannot drop into itself. With a keyboard, activate a handle, tab to the destination arrow and press Enter. Escape cancels the move.

Chat and the main workspace view stay in place. The browser profile saves the secondary panel tree for each chat. Reloading restores available views. It is separate from a named device layout. On small screens, return to the single active view and use the panel switcher.
