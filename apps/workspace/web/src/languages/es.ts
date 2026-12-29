import approvals from "./es/approvals.js";
import backups from "./es/backups.js";
import catalogue from "./es/catalogue.js";
import chat from "./es/chat.js";
import coding from "./es/coding.js";
import connections from "./es/connections.js";
import devices from "./es/devices.js";
import extensions from "./es/extensions.js";
import keyboard from "./es/keyboard.js";
import navigation from "./es/navigation.js";
import notes from "./es/notes.js";
import operations from "./es/operations.js";
import projects from "./es/projects.js";
import providers from "./es/providers.js";
import settings from "./es/settings.js";
import sharing from "./es/sharing.js";
import skills from "./es/skills.js";
import tasks from "./es/tasks.js";
import workspace from "./es/workspace.js";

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
export { default as books } from "./es/books.js";
