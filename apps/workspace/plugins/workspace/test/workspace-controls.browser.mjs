import { fauxAssistantMessage, fauxThinking, fauxText } from "@tome/ai";
import assert from "node:assert/strict";
import { expectActionFailure, visitPage } from "../../../test/browser/browser-host.mjs";

const controls = `
export default function({ React, MessageInput }) {
	const el = React.createElement;
	const mark = name => ({ children }) => el("div", { style: { display: "contents" }, "data-control": name }, children);
	return {
		TomeMenu: ({ navigate }) => el("button", { onClick: () => navigate("/settings/preferences") }, "Writing preferences"),
		ModelPicker: mark("models"),
		ThinkingLevelMenu({ level, levels, choose }) {
			return el("select", { "aria-label": "Effort", value: level, onChange: (e) => choose(e.target.value) },
				...levels.map(value => el("option", { key: value }, value)));
		},
		ProjectPicker: mark("project"),
		ProfilePicker: ({active, profiles, select}) => el("select", {"aria-label":"Writer",value:active.id,onChange: e=>select(e.target.value)}, ...profiles.map(p=>el("option",{key:p.id,value:p.id},p.name))),
		CommandMenu: mark("commands"),
		CommandPalette({ profileId, onClose }) {
			return el("button", {onClick:onClose}, "Search " + profileId);
		},
		ThreadSidebar: mark("sidebar"),
		ThreadMenu: ({ actions }) => el(React.Fragment, null, actions.pin, actions.settings, actions.remove),
		SettingsRow({ destination, children, open }) {
			return destination === "appearance" ? el("button", { onClick: open }, "Writing style") : children;
		},
		SettingsMenu: mark("pages"),
		SettingsSection({ tab, children }) {
			return el("div", { "data-section": tab }, children);
		},
		Setting(props) {
			if (props.field === "conversationView") return el("button", {
				disabled: props.saving, onClick: () => props.onChange(!props.value)
			}, props.value ? "Expand messages" : "Condense messages");
			if (props.field === "userName") return el("button", {
				disabled: props.saving, onClick: () => props.onChange("Mira")
			}, "Writing as " + props.value);
			if (props.field === "font") return el("button", {
				onClick: () => props.onChange(props.choices[1])
			}, "Typeface " + props.value);
			if (props.field === "chatBlur") return el("button", {
				disabled: props.disabled, onClick: () => props.onChange(props.max)
			}, "Blur " + props.value);
			if (props.field === "mode") return el("button", {
				onClick: () => props.onChange("light")
			}, "Mode " + props.value);
			if (props.field === "language" || props.field === "wallpaper") return mark(props.field)(props);
			return props.children;
		},
		MessageInput({ opening, onDraftChange, ...props }) {
			const [notice, setNotice] = React.useState("");
			const report = React.useCallback(async (draft, sending) => {
				onDraftChange?.(draft, sending);
				setNotice(draft?.text ? (sending ? "Sending " : "Draft ") + draft.text : "");
			}, [onDraftChange]);
			return el(React.Fragment, null, el("output", null, notice),
				el(MessageInput, { ...props, opening: props.channelId ? undefined : opening, onDraftChange: report }));
		},
		AbovePrompt: ({ replaceDraft, draft }) => el("button", { type: "button",
			onClick: () => replaceDraft("Review " + draft) }, "Add instruction"),
		ReplyStatus: ({ phase, children }) => el("span", { "data-phase": phase }, children)
	};
}`;

export async function checkWorkspaceControls({ page, server, faux }) {
	const writer = await server.db.createProfile({ name: "Copy editor" });
	const visit = (path) => visitPage(page, server.url + path);
	const button = (name) => page.getByRole("button", { name, exact: typeof name === "string" });
	await visit("/settings/extensions");
	await page.getByLabel("Workspace module file").setInputFiles({
		name: "writing.mjs",
		mimeType: "text/javascript",
		buffer: Buffer.from(controls),
	});
	await button("Trust and install").click();
	await page.getByLabel("Chat workspace", { exact: true }).waitFor();
	await visit("/");
	await page.locator('[data-control="project"]').getByText("Choose project").waitFor();
	const input = page.getByLabel("Message", { exact: true });
	const profile = page.getByRole("combobox", { name: "Writer" });
	await profile.selectOption(writer.id);
	await page.keyboard.press("Control+k");
	await button(`Search ${writer.id}`).click();
	await input.fill("Draft for editor");
	await profile.selectOption("agent-tome");
	assert.equal(await input.inputValue(), "");
	await profile.selectOption(writer.id);
	assert.equal(await input.inputValue(), "Draft for editor");
	await profile.selectOption("agent-tome");
	await input.fill("my brief");
	await button("Add instruction").click();
	assert.equal(await input.inputValue(), "Review my brief");
	assert.ok(await input.evaluate((field) => field === document.activeElement));
	await expectActionFailure(page, button("Send message"), `${server.url}/api/channels`, "Could not start the review.");
	assert.equal(await input.inputValue(), "Review my brief");
	await input.fill("/help");
	await page.locator('[data-control="commands"] [role="listbox"]').waitFor();
	await input.press("Escape");
	await button("Writing preferences").click();
	await page.locator('[data-control="pages"] nav').waitFor();
	await page.locator('[data-section="preferences"]').waitFor();
	await page.locator('[data-section="preferences"]').getByText("Your name").waitFor({ state: "hidden" });
	await button(/^Writing as /).click();
	await button("Writing as Mira").waitFor();
	assert.equal((await server.db.getSettings()).userName, "Mira");
	await button("Condense messages").click();
	await button("Expand messages").waitFor();
	assert.equal((await server.db.getSettings()).conversationView, "compact");
	await visit("/settings/general");
	const picker = page.locator('[data-control="models"]').getByLabel("Effort");
	await picker.selectOption("high");
	await page.waitForFunction(() => document.querySelector('select[aria-label="Effort"]')?.value === "high");
	assert.equal((await server.db.getSettings()).defaultThinking, "high");
	await visit("/settings/permissions");
	await page.getByRole("switch", { name: "Ask before acting" }).waitFor();
	await page.getByLabel("Find a setting").fill("wallpaper");
	assert.ok(await button("Writing style").isVisible(), "A custom control can be the only matching setting");
	assert.equal(await page.getByText("No matching settings").isVisible(), false);
	await button("Writing style").click();
	await page.locator('[data-control="language"] select').waitFor();
	await page.locator('[data-control="wallpaper"]').getByRole("button", { name: "Black" }).click();
	await button(/^Mode /).click();
	await button("Mode light").waitFor();
	await button(/^Blur /).click();
	await button("Blur 16").waitFor();
	const font = button(/^Typeface /);
	const old = await font.textContent();
	await font.click();
	assert.notEqual(await font.textContent(), old);
	const chat = await server.runtime.createChannel({ agentId: "agent-tome" });
	await visit(`/channel/${chat.id}`);
	await button(/^Actions for /)
		.first()
		.click();
	await page.getByRole("menuitem", { name: "Pin conversation" }).waitFor();
	assert.equal(await page.getByRole("menuitem", { name: "Archive thread" }).count(), 0);
	await page.getByRole("menuitem", { name: "Delete conversation" }).click();
	await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
	assert.ok(await server.db.getChannel(chat.id));
	await button("Thread sidebar").click();
	await page.locator('[data-control="sidebar"]').getByRole("complementary", { name: "Thread sidebar" }).waitFor();
	faux.setResponses([fauxAssistantMessage([fauxThinking("Reviewing the final draft"), fauxText("Looks good.")])]);
	const receipt = Promise.withResolvers();
	await page.route(
		`${server.url}/api/channels/${chat.id}/messages`,
		async (route) => {
			await receipt.promise;
			await route.continue();
		},
		{ times: 1 },
	);
	try {
		await input.fill("Read the short story");
		await input.press("Enter");
		await page.getByText("Sending Read the short story", { exact: true }).waitFor();
		await input.fill("Check the ending");
		await page.getByText("Draft Check the ending", { exact: true }).waitFor();
	} finally {
		receipt.resolve();
	}
	await page.locator('[data-phase="finished"]').getByText("Reasoning summary", { exact: true }).waitFor();
	assert.equal(await input.inputValue(), "Check the ending");
	await visit("/settings/extensions");
	assert.equal(await button("Writing preferences").count(), 0);
	await button("Remove workspace").click();
	await visit("/");
	await button("tome menu").waitFor();
	assert.equal(await button("Add instruction").count(), 0);
}
