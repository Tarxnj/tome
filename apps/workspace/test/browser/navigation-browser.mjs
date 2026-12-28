import { checkVoiceControls } from "../../plugins/voice/test/controls.browser.mjs";
import { checkHomeProgress } from "../../plugins/home/test/progress.browser.mjs";
import { checkForwardedApp } from "../../plugins/preview/test/remote-preview.browser.mjs";
import { checkSkillUpdates } from "../../plugins/skills/test/skills.browser.mjs";
import { checkPausedProject, checkProjectOptions } from "../../plugins/projects/test/project-options.browser.mjs";
import { checkSocketRecovery } from "../../plugins/computer/test/socket-recovery.browser.mjs";
import { checkConnectionControls } from "../../plugins/devices/test/connection-controls.browser.mjs";
import { checkChatActions, checkModelDeadline, checkRetry } from "../../plugins/chat/test/chat-recovery.browser.mjs";
import { checkAttachmentCommands } from "../../plugins/chat/test/message-input.browser.mjs";
import { checkForkIntent, checkReadOnlyCommand } from "../../plugins/chat/test/chat-branches.browser.mjs";
import { checkToolAccess } from "../../plugins/tools/test/tool-access.browser.mjs";
import { checkAppearance, checkPhotoUpgrade } from "../../plugins/appearance/test/appearance.browser.mjs";
import {
	checkWorkspaceFiles,
	checkHostRecovery,
	checkDevicePanels,
	checkBlockedStorage,
} from "../../plugins/extension-manager/test/device-files.browser.mjs";
import { checkWorkspaceStartup } from "../../plugins/workspace/test/workspace-startup.browser.mjs";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { fauxProvider } from "@tome/ai";
import { checkSearch } from "../../plugins/workspace/test/palette.browser.mjs";
import {
	checkDefaultModel,
	checkDeletion,
	checkDelayedCreate,
	checkWorkspaceRecovery,
} from "../../plugins/workspace/test/workspace-recovery.browser.mjs";
import { chromiumOptions, collectPage, createTestHost, webDistDir } from "./browser-host.mjs";

export const navigationChecks = [1360, 390].flatMap((width) => [
	{ width, area: "conversations", check: checkConversations },
	{ width, area: "device settings", check: checkDeviceSettings },
	{ width, area: "project recovery", check: checkProjectRecovery },
]);

export async function checkNavigation({ width, check }) {
	const browser = await chromium.launch(chromiumOptions);
	try {
		const fixture = await createTestHost({ webDistDir });
		const { host } = fixture;
		try {
			const model = fauxProvider({
				provider: "navigation",
				models: [{ id: "navigation", name: "Sample", reasoning: true }],
			});
			host.auth.models.setProvider(model.provider);
			await host.db.updateSettings({
				defaultProvider: "navigation",
				defaultModel: "navigation",
				onboardingCompleted: true,
			});
			const viewport = { viewport: { width, height: 844 }, hasTouch: width < 768 };
			const page = await browser.newPage(viewport);
			const errors = [];
			page.on("pageerror", (e) => errors.push(e.message));
			page.setDefaultTimeout(7500);
			await check(page, host, model, width);
			await collectPage(page);
			await page.close();
			assert.deepEqual(errors, []);
		} finally {
			await fixture.dispose();
		}
	} finally {
		await browser.close();
	}
}

async function checkConversations(page, host, model) {
	await checkDeletion(page, host);
	await checkDefaultModel(page, host);
	await checkDelayedCreate(page, host);
	await checkSearch(page, host, model);
	await checkWorkspaceRecovery(page, host);
	await checkForkIntent(page, host, model);
	await checkReadOnlyCommand(page, host);
	await checkAttachmentCommands(page, host);
	await checkRetry(page, host, model);
	await checkModelDeadline(page, host, model);
	await checkChatActions(page, host, model);
}

async function checkDeviceSettings(page, host, model, width) {
	await checkConnectionControls(page, host);
	await checkToolAccess(page, host, model);
	await checkAppearance(page, host);
	if (width === 1360) await checkPhotoUpgrade(page, host);
	await checkWorkspaceFiles(page, host);
	await checkDevicePanels(page, host);
	await checkHostRecovery(page, host);
	await checkBlockedStorage(page, host);
	await checkWorkspaceStartup(page, host);
}

async function checkProjectRecovery(page, host, model) {
	await checkHomeProgress(page, host, model);
	await checkSkillUpdates(page, host);
	await checkPausedProject(page, host);
	await checkProjectOptions(page, host);
	await checkForwardedApp(page, host);
	await checkSocketRecovery(page, host);
	await checkVoiceControls(page, host, model);
}

if (import.meta.main) for (const item of navigationChecks) await checkNavigation(item);
