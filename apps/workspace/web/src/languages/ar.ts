import approvals from "./ar/approvals.js";
import backups from "./ar/backups.js";
import catalogue from "./ar/catalogue.js";
import chat from "./ar/chat.js";
import coding from "./ar/coding.js";
import connections from "./ar/connections.js";
import devices from "./ar/devices.js";
import extensions from "./ar/extensions.js";
import keyboard from "./ar/keyboard.js";
import navigation from "./ar/navigation.js";
import notes from "./ar/notes.js";
import operations from "./ar/operations.js";
import projects from "./ar/projects.js";
import providers from "./ar/providers.js";
import settings from "./ar/settings.js";
import sharing from "./ar/sharing.js";
import skills from "./ar/skills.js";
import tasks from "./ar/tasks.js";
import workspace from "./ar/workspace.js";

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
export { default as books } from "./ar/books.js";
