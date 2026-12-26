import { isMcpLoopback, mcpEndpointProblem } from "@tome/mcp/config";
import { Type, type Static } from "typebox";
export const GMAIL_READ_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
export const GMAIL_COMPOSE_SCOPE = "https://www.googleapis.com/auth/gmail.compose";

export const DirectoryAppSchema = Type.Object({ name: Type.String(), description: Type.String(), url: Type.String() });
export type DirectoryApp = Static<typeof DirectoryAppSchema>;

const GITHUB_MCP_URL = "https://api.githubcopilot.com/mcp/";
export const APP_PRESETS = [
	{
		name: "GitHub",
		description: "Repositories, issues and pull requests",
		url: GITHUB_MCP_URL,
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

export function appForAddress(address: string | null) {
	const url = address && URL.parse(address)?.href;
	return APP_PRESETS.find((app) => app.url === url);
}

export function isGitHubApp(address: string | null) {
	return appForAddress(address)?.url === GITHUB_MCP_URL;
}

export function googleAppScope(url: string | null) {
	const app = appForAddress(url);
	return app && "googleScope" in app ? app.googleScope : undefined;
}

/** The agent suggests an address. Only the host identifies the service and selects its sign-in. */
export function suggestedApp(value: unknown) {
	if (typeof value !== "string" || value.length > 512) return;
	const preset = APP_PRESETS.find((app) => app.name.toLowerCase() === value.trim().toLowerCase());
	const address = preset?.url ?? value.trim();
	if (!/^https?:\/\//i.test(address) || /[?#@\\\s]/.test(address)) return;
	const url = URL.parse(address);
	if (!url || mcpEndpointProblem(url, true)) return;
	return {
		name: appForAddress(url.href)?.name ?? url.hostname.slice(0, 80),
		url: url.href,
		local: isMcpLoopback(url),
	};
}
