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

export const navigationWidths = [1360, 390];
export async function checkNavigation(width) {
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
			await checkConnectionControls(page, host);
			await checkToolAccess(page, host, model);
			await checkAppearance(page, host);
			if (width === 1360) await checkPhotoUpgrade(page, host);
			await checkWorkspaceFiles(page, host);
			await checkDevicePanels(page, host);
			await checkHostRecovery(page, host);
			await checkBlockedStorage(page, host);
			await checkWorkspaceStartup(page, host);
			await collectPage(page);
			await page.close();
			const recovery = await browser.newPage(viewport);
			recovery.on("pageerror", (e) => errors.push(e.message));
			recovery.setDefaultTimeout(7500);
			await checkHomeProgress(recovery, host, model);
			await checkSkillUpdates(recovery, host);
			await checkPausedProject(recovery, host);
			await checkProjectOptions(recovery, host);
			await checkForwardedApp(recovery, host);
			await checkSocketRecovery(recovery, host);
			await checkVoiceControls(recovery, host, model);
			await collectPage(recovery);
			await recovery.close();
			assert.deepEqual(errors, []);
		} finally {
			await fixture.dispose();
		}
	} finally {
		await browser.close();
	}
}

if (import.meta.main) for (const width of navigationWidths) await checkNavigation(width);
