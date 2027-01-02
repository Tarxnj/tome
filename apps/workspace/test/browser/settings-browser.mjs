import {
	checkLayoutPresets,
	checkProjectSetup,
	checkProjectWorkspaces,
} from "../../plugins/workspace/test/project-workspaces.browser.mjs";
import {
	checkWidgetDrafts,
	checkWidgetDraftReview,
	checkWidgetDraftIsolation,
} from "../../plugins/attachments/test/widget-drafts.browser.mjs";
import { checkAnswerDraft } from "../../plugins/chat/test/answer-draft.browser.mjs";
import { checkInteractiveWorksheet } from "../../plugins/chat/test/interactive-worksheet.browser.mjs";
import { checkWidgets } from "../../plugins/attachments/test/widgets.browser.mjs";
import {
	checkWorkspaceUpdates,
	checkWorkspaceRecovery,
	checkWorkspaceFallback,
} from "../../plugins/workspace/test/workspace-updates.browser.mjs";
import { checkSessionParts } from "../../plugins/subagents/test/session-parts.browser.mjs";
import { checkChatParts } from "../../plugins/chat/test/chat-parts.browser.mjs";
import { checkAccessParts } from "../../plugins/devices/test/access-parts.browser.mjs";
import { checkPanelParts } from "../../plugins/workspace/test/panel-parts.browser.mjs";
import { checkWorkspaceParts } from "../../plugins/workspace/test/workspace-parts.browser.mjs";
import { checkWorkspaceViews } from "../../plugins/workspace/test/workspace-views.browser.mjs";
import {
	checkKeyboardShortcuts,
	checkShortcutSequences,
	checkShortcutPreferences,
	checkContextualShortcuts,
	checkShortcutApprovals,
} from "../../plugins/workspace/test/keyboard-shortcuts.browser.mjs";
import {
	checkPendingWork,
	checkPendingDependencies,
	checkPendingWithoutTimings,
} from "../../plugins/workspace/test/pending-work.browser.mjs";
import { checkLargeReview, checkRevisionReviews } from "../../plugins/git/test/reviews.browser.mjs";
import { checkWorkspaceControls } from "../../plugins/workspace/test/workspace-controls.browser.mjs";
import { checkDiscord } from "../../plugins/discord/test/discord.browser.mjs";
import { checkReports } from "../../plugins/reports/test/reports.browser.mjs";
import { checkActiveWork } from "../../plugins/approvals/test/active-work.browser.mjs";
import { checkAutomaticBackups, checkDesktopRestore } from "../../plugins/backups/test/data-settings.browser.mjs";
import {
	checkMinimalHost,
	checkLayout,
	checkPreview,
	checkUiExtensions,
	checkWallpaper,
} from "../../plugins/extension-manager/test/extensions.browser.mjs";
import { checkReasoningSummary } from "../../plugins/chat/test/reasoning-summary.browser.mjs";
import { checkThreads } from "../../plugins/subagents/test/threads.browser.mjs";
import { checkCustomization } from "../../plugins/appearance/test/customization.browser.mjs";
import { checkProjectAppearance } from "../../plugins/appearance/test/project-appearance.browser.mjs";
import { checkPreferenceRejoin, checkPreferenceUpgrade } from "../../plugins/appearance/test/appearance.browser.mjs";
import { checkLanguage } from "../../plugins/appearance/test/language.browser.mjs";
import { checkThemes } from "../../plugins/appearance/test/themes.browser.mjs";
import { checkSettingsNavigation } from "../../plugins/workspace/test/settings-navigation.browser.mjs";
import { checkStandingRules } from "../../plugins/approvals/test/standing-rules.browser.mjs";
import { checkGuestLinks } from "../../plugins/sharing/test/guest-links.browser.mjs";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { chromium } from "playwright-core";
import { checkAgentSettings } from "../../plugins/agents/test/agent-settings.browser.mjs";
import { checkPromptTemplates } from "../../plugins/skills/test/templates.browser.mjs";
import { checkContextMentions } from "../../plugins/chat/test/context-mentions.browser.mjs";
import { checkGuidedSession } from "../../plugins/home/test/guided-session.browser.mjs";
import { checkManagedShortcuts } from "../../plugins/workspace/test/managed-shortcuts.browser.mjs";
import { checkManagedPluginSettings } from "../../plugins/workspace/test/plugin-settings.browser.mjs";
import { checkRemoteBackups } from "../../plugins/backups/test/remote-backups.browser.mjs";
import { checkSshSetup } from "../../plugins/execution/test/ssh-setup.browser.mjs";
import { checkPluginLanguages } from "../../plugins/workspace/test/workspace-language.browser.mjs";
import { checkScriptLimits } from "../../plugins/coding/test/script-limits.browser.mjs";
import { checkInterfaceLanguages } from "../../plugins/appearance/test/interface-languages.browser.mjs";
import { checkInputHandlers } from "../../plugins/workspace/test/input-handlers.browser.mjs";
import { checkDocumentPassage } from "../../plugins/notes/test/documents.browser.mjs";
import { checkCommands } from "../../plugins/chat/test/commands.browser.mjs";
import { checkFollowLatest, checkFollowSteps } from "../../plugins/chat/test/follow-latest.browser.mjs";
import { checkRetryProgress } from "../../plugins/chat/test/chat-recovery.browser.mjs";
import { checkCompaction } from "../../plugins/chat/test/compaction.browser.mjs";
import {
	checkAccountModels,
	checkAccounts,
	checkPluginAccounts,
	checkEndpointDiscovery,
} from "../../plugins/providers/test/accounts.browser.mjs";
import { checkEndpointModels } from "../../plugins/providers/test/endpoint-models.browser.mjs";
import { checkShellPermissions } from "../../plugins/tools/test/tool-access.browser.mjs";
import { checkAppConnections } from "../../plugins/connections/test/app-connections.browser.mjs";
import { checkMcpSignIn } from "../../plugins/connections/test/mcp-sign-in.browser.mjs";
import { chromiumOptions, collectPage, visitPage, createTomeServer, webDistDir } from "./browser-host.mjs";

import { checkChatInstall, checkPackageInstall } from "../../plugins/extension-manager/test/packages.browser.mjs";
import {
	checkProjectContribution,
	checkLivePluginRepair,
} from "../../plugins/extension-manager/test/device-work.browser.mjs";
export const settingsChecks = [
	checkLivePluginRepair,
	checkProjectContribution,
	checkChatInstall,
	checkPackageInstall,
	checkCompaction,
	checkRetryProgress,
	checkFollowLatest,
	checkFollowSteps,
	checkLayoutPresets,
	checkProjectAppearance,
	checkPreferenceUpgrade,
	checkPreferenceRejoin,
	checkProjectSetup,
	checkProjectWorkspaces,
	checkWorkspaceControls,
	checkPendingWork,
	checkPendingDependencies,
	checkPendingWithoutTimings,
	checkKeyboardShortcuts,
	checkShortcutSequences,
	checkShortcutPreferences,
	checkContextualShortcuts,
	checkShortcutApprovals,
	checkWorkspaceViews,
	checkWorkspaceParts,
	checkPanelParts,
	checkLargeReview,
	checkRevisionReviews,
	checkAccessParts,
	checkChatParts,
	checkSessionParts,
	checkWorkspaceUpdates,
	checkWorkspaceRecovery,
	checkWorkspaceFallback,
	checkReports,
	checkDiscord,
	checkAgentPreferences,
	checkConnections,
	checkProviderSettings,
	checkPluginAccounts,
	checkEndpointModels,
	checkPromptTemplates,
	checkContextMentions,
	checkGuidedSession,
	checkManagedShortcuts,
	checkManagedPluginSettings,
	checkRemoteBackups,
	checkSshSetup,
	checkPluginLanguages,
	checkScriptLimits,
	checkInterfaceLanguages,
	checkInputHandlers,
	checkDocumentPassage,
	checkCommands,
	checkPreferences,
	checkShellPermissions,
	checkAppearance,
	checkCustomization,
	checkThemes,
	checkWidgets,
	checkWidgetDrafts,
	checkWidgetDraftReview,
	checkWidgetDraftIsolation,
	checkInteractiveWorksheet,
	checkAnswerDraft,
	checkLanguage,
	checkAutomaticBackups,
	checkDesktopRestore,
	checkActiveWork,
	checkMcpSignIn,
];

export async function runSettingsCheck(check, existingBrowser, pageOptions = {}) {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-settings-"));
	let server;
	let browser, context;
	try {
		server = await createTomeServer({ port: 0, dataDir, useLock: false, webDistDir });
		const faux = fauxProvider({
			provider: "browser-fixture",
			models: [{ id: "reasoning", name: "Studio Reasoning", reasoning: true }],
		});
		server.auth.models.setProvider(faux.provider);
		await server.db.updateSettings({
			defaultProvider: "browser-fixture",
			defaultModel: "reasoning",
			onboardingCompleted: true,
		});
		browser = existingBrowser ?? (await chromium.launch(chromiumOptions));
		context = await browser.newContext({ viewport: { width: 1360, height: 870 }, ...pageOptions });
		const page = await context.newPage();
		page.setDefaultTimeout(15000);
		const errors = [];
		page.on("pageerror", (error) => errors.push(error.message));
		await check({ page, server, dataDir, browser, faux });
		assert.deepEqual(errors, []);
		await collectPage(page);
	} finally {
		try {
			if (existingBrowser) await context?.close();
			else await browser?.close();
		} finally {
			try {
				await server?.close();
			} finally {
				await rm(dataDir, { recursive: true, force: true });
			}
		}
	}
}

if (import.meta.main) {
	for (const check of settingsChecks) await runSettingsCheck(check);
}

async function checkAgentPreferences({ page, server }) {
	await checkAgentSettings(page, server);
}

async function checkConnections({ page, server, faux }) {
	faux.setResponses([fauxAssistantMessage("Studio responded remotely.")]);
	await checkAppConnections(page, server);
}

async function checkProviderSettings({ page, server }) {
	await checkAccounts(page, server);
	await checkAccountModels(page, server);
	await checkEndpointDiscovery(page, server);
}

async function checkPreferences({ page, server, dataDir, browser }) {
	await checkGuestLinks(page, server, dataDir);
	await checkProfileSave(page, server);
	await checkActivityRetry(page, server);
	await checkStandingRules(page, server);
	await checkSettingsNavigation(browser);
	console.log("Browser passed guest links, preferences, retry controls, permission rules and settings navigation.");
}

async function checkAppearance({ page, server, dataDir, faux }) {
	const chat = await server.runtime.createChannel({ agentId: "agent-tome", approvalMode: "ask_always" });
	console.log("Checking customization, layouts and preview");
	await checkUiExtensions(page, server);
	await checkWallpaper(page, server);
	await checkLayout(page, server);
	await checkThreads(page, server);
	faux.setResponses([fauxAssistantMessage("Review complete.")]);
	await checkPreview(page, server, chat);
	await checkReasoningSummary(page, server);
	await checkMinimalHost(page, join(dataDir, "lean"), faux);
}

async function checkProfileSave(page, server) {
	await visitPage(page, `${server.url}/settings/preferences`);
	const name = page.getByLabel("Your name", { exact: true });
	await name.fill("First edit");
	const gate = Promise.withResolvers();
	const patch = page.waitForRequest("**/api/settings");
	await page.route(
		"**/api/settings",
		async (route) => {
			await gate.promise;
			await route.continue();
		},
		{ times: 1 },
	);
	const save = page.getByRole("button", { name: "Save changes", exact: true });
	await save.click();
	try {
		assert.deepEqual((await patch).postDataJSON(), { userName: "First edit" });
		await name.fill("Second edit");
	} finally {
		gate.resolve();
	}
	await save.waitFor();
	assert.equal(await name.inputValue(), "Second edit");
	await name.press("Enter");
	await page.getByRole("button", { name: "Saved", exact: true }).waitFor();
	await visitPage(page);
	assert.equal(await name.inputValue(), "Second edit");
}

async function checkActivityRetry(page, server) {
	await page.route("**/api/audit", (route) => route.fulfill({ status: 503, json: { error: "Unavailable" } }));
	await visitPage(page, `${server.url}/activity`);
	await page.getByRole("alert").filter({ hasText: "Couldn’t load activity" }).waitFor();
	assert.equal(await page.getByText("No events yet").count(), 0);
	await page.unroute("**/api/audit");
	await page.route("**/api/audit", (route) => route.fulfill({ json: [] }), { times: 1 });
	await page.getByRole("button", { name: "Retry", exact: true }).click();
	await page.getByText("No events yet").waitFor();
	const download = page.getByRole("button", { name: "Export CSV" });
	await page.route("**/api/audit/export.csv", (r) => r.fulfill({ status: 401 }), { times: 1 });
	await download.click();
	await page.getByText("Download failed (401)").waitFor();
	const [csv] = await Promise.all([page.waitForEvent("download"), download.click()]);
	assert.equal(csv.suggestedFilename(), "tome-activity.csv");
	assert.equal(
		(await readFile(await csv.path(), "utf8")).split("\n")[0],
		"Time,Agent,Started By,Action,Tool,Subject,Outcome,Decision",
	);
	assert.equal(await page.getByText("Download failed (401)").count(), 0);
}
