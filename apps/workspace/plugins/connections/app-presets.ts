import { Type, type Static } from "typebox";
export const GMAIL_READ_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
export const GMAIL_COMPOSE_SCOPE = "https://www.googleapis.com/auth/gmail.compose";

export const DirectoryAppSchema = Type.Object({ name: Type.String(), description: Type.String(), url: Type.String() });
export type DirectoryApp = Static<typeof DirectoryAppSchema>;

export const APP_PRESETS = [
	{
		name: "GitHub",
		description: "Repositories, issues and pull requests",
		url: "https://api.githubcopilot.com/mcp/",
		tokenUrl: "https://github.com/settings/personal-access-tokens/new",
	},
	{
		name: "Gmail",
		description: "Inbox, drafts and outgoing mail",
		url: "https://gmailmcp.googleapis.com/mcp/v1",
		googleScope: GMAIL_READ_SCOPE,
	},
	{
		name: "Google Calendar",
		description: "Events and availability",
		url: "https://calendarmcp.googleapis.com/mcp/v1",
		googleScope: "https://www.googleapis.com/auth/calendar.readonly",
	},
	{
		name: "Google Drive",
		description: "Find files and read their contents",
		url: "https://drivemcp.googleapis.com/mcp/v1",
		googleScope: "https://www.googleapis.com/auth/drive.readonly",
	},
] as const;

export function googleAppScope(url: string | null) {
	const app = APP_PRESETS.find((app) => app.url === url);
	return app && "googleScope" in app ? app.googleScope : undefined;
}
