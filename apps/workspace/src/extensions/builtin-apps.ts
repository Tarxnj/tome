import { discordApp } from "../../plugins/discord/server/routes.js";
import { reportsApp } from "../../plugins/reports/server/routes.js";
import { previewApp } from "../../plugins/preview/server/routes.js";
import { inboxApp } from "../../plugins/inbox/server/routes.js";
import { gitApp } from "../../plugins/git/server/routes.js";
import { notesApp } from "../../plugins/notes/server/routes.js";
import { projectsApp } from "../../plugins/projects/server/create-project.js";
import { executionApp } from "../../plugins/execution/server/routes.js";
import { workspaceApp } from "../../plugins/workspace/server/routes.js";
import { backupsApp } from "../../plugins/backups/server/routes.js";
import { voiceApp } from "../../plugins/voice/server/routes.js";
import { providersApp } from "../../plugins/providers/server/routes.js";
import { toolsApp } from "../../plugins/tools/server/routes.js";
import { agentsApp } from "../../plugins/agents/server/routes.js";
import { chatApp } from "../../plugins/chat/server/routes.js";
import { skillsApp } from "../../plugins/skills/server/routes.js";
import { computerApp } from "../../plugins/computer/server/routes.js";
import { connectionsApp } from "../../plugins/connections/server/routes.js";
import { attachmentsApp } from "../../plugins/attachments/server/routes.js";
import { approvalsApp } from "../../plugins/approvals/server/routes.js";
import type { AppExtension } from "./app-registry.js";
export const builtinApps: readonly AppExtension[] = [
	executionApp,
	projectsApp,
	gitApp,
	workspaceApp,
	reportsApp,
	discordApp,
	backupsApp,
	voiceApp,
	providersApp,
	toolsApp,
	agentsApp,
	chatApp,
	inboxApp,
	notesApp,
	skillsApp,
	computerApp,
	connectionsApp,
	attachmentsApp,
	previewApp,
	approvalsApp,
];
