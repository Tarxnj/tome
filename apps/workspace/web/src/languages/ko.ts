import approvals from "./ko/approvals.js";
import backups from "./ko/backups.js";
import catalogue from "./ko/catalogue.js";
import chat from "./ko/chat.js";
import coding from "./ko/coding.js";
import connections from "./ko/connections.js";
import devices from "./ko/devices.js";
import extensions from "./ko/extensions.js";
import keyboard from "./ko/keyboard.js";
import navigation from "./ko/navigation.js";
import notes from "./ko/notes.js";
import operations from "./ko/operations.js";
import projects from "./ko/projects.js";
import providers from "./ko/providers.js";
import settings from "./ko/settings.js";
import sharing from "./ko/sharing.js";
import skills from "./ko/skills.js";
import tasks from "./ko/tasks.js";
import workspace from "./ko/workspace.js";

export default {
	...approvals,
	...backups,
	...catalogue,
	...chat,
	...coding,
	...connections,
	...devices,
	...extensions,
	...keyboard,
	...navigation,
	...notes,
	...operations,
	...projects,
	...providers,
	...settings,
	...sharing,
	...skills,
	...tasks,
	...workspace,
};
export { default as books } from "./ko/books.js";
