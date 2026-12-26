import { mcpEndpointProblem } from "./http-endpoint.ts";
export { mcpEndpointProblem, isMcpLoopback, mcpSignInCode } from "./http-endpoint.ts";
import { Type, type Static } from "typebox";
import { isRecord } from "@tome/spine/json";
import { trySchema } from "@tome/spine/schema";

const accessToken = Type.String({ trim: true, minLength: 1, maxLength: 8192, pattern: "^[!-~]+$" });
/** An opaque identifier issued to an OAuth client. */
export const McpClientIdSchema = Type.String({ trim: true, minLength: 1, maxLength: 1024, pattern: "^[!-~]+$" });
/** Credentials can be entered separately or reviewed as part of a file import. */
export const McpAuthenticationSchema = Type.Union([
	Type.Object({ method: Type.Literal("automatic") }, { additionalProperties: false }),
	Type.Object(
		{ method: Type.Literal("browser"), clientId: Type.Optional(McpClientIdSchema) },
		{ additionalProperties: false },
	),
	Type.Object({ method: Type.Literal("token"), bearerToken: accessToken }, { additionalProperties: false }),
]);
export type McpAuthentication = Static<typeof McpAuthenticationSchema>;

/** Portable environment names supported by local MCP launches. */
export function isMcpVariableName(key: string) {
	return /^[a-z_][a-z0-9_]*$/i.test(key) && key !== "__proto__";
}

/** Optional values for callers accepting credentials alongside server settings. */
export const mcpCredentialFields = {
	bearerToken: Type.Optional(accessToken),
	clientId: Type.Optional(McpClientIdSchema),
};

/** A server ready for review. Sensitive values must stay on the device until the user accepts the entry. */
export type McpFileServer = { name: string } & (
	| { transport: "http"; url: string; auth: McpAuthentication }
	| { transport: "stdio"; command: string; cwd?: string; args: string[]; env: Record<string, string> }
);
type Entry = McpFileServer | { name: string; error: string };

const literal = Type.String({ pattern: "^(?!.*\\$\\{)[^\\r\\n\\u0000]*$" });
const local = Type.Object(
	{
		type: Type.Optional(Type.Literal("stdio")),
		command: literal,
		cwd: Type.Optional(literal),
		args: Type.Array(literal, { default: [] }),
		env: Type.Record(Type.String(), literal, { default: {} }),
		enabled: Type.Optional(Type.Boolean()),
		disabled: Type.Optional(Type.Boolean()),
	},
	{ additionalProperties: false },
);
const remote = Type.Object(
	{
		type: Type.Optional(Type.Enum(["http", "streamable-http"])),
		url: literal,
		oauth: Type.Optional(Type.Object({ clientId: Type.Optional(literal) }, { additionalProperties: false })),
		headers: Type.Record(Type.String(), literal, { default: {} }),
		enabled: Type.Optional(Type.Boolean()),
		disabled: Type.Optional(Type.Boolean()),
	},
	{ additionalProperties: false },
);

function entry(name: string, value: unknown): Entry {
	const error = (error: string) => ({ name, error });
	if (!name.trim() || name.length > 80 || !isRecord(value)) return error("Check the server name and settings.");
	if (value.disabled === true || value.enabled === false) return error("Disabled in this file.");
	if ("command" in value) {
		const item = trySchema(local, value).data;
		if (!item?.command.trim() || !Object.keys(item.env).every(isMcpVariableName))
			return error("Use a command with literal arguments and environment variables.");
		if (item.cwd !== undefined && !/^(?:\/|[A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/.test(item.cwd))
			return error("Use an absolute working folder on the host.");
		return {
			name,
			transport: "stdio",
			...(item.cwd && { cwd: item.cwd }),
			command: item.command,
			args: item.args,
			env: item.env,
		};
	}
	const item = trySchema(remote, value).data;
	const target = item && URL.parse(item.url);
	if (!item || !target || mcpEndpointProblem(target, false) || target.search)
		return error("Use an HTTP endpoint without a query, fragment or embedded credentials.");
	const headers = Object.entries(item.headers);
	const header = headers[0];
	if (item.oauth) {
		const auth = trySchema(McpAuthenticationSchema, { method: "browser", ...item.oauth }).data;
		const issue = mcpEndpointProblem(target, true);
		if (issue) return error(issue);
		if (header || !auth) return error("Use a public OAuth client ID without extra headers.");
		return { name, transport: "http", url: item.url, auth };
	}
	if (!header) return { name, transport: "http", url: item.url, auth: { method: "automatic" } };
	const token = header[0].toLowerCase() === "authorization" && header[1].match(/^Bearer +(\S+)$/i)?.[1];
	const auth = trySchema(McpAuthenticationSchema, { method: "token", bearerToken: token }).data;
	if (headers.length !== 1 || target.protocol !== "https:" || !auth)
		return error("Only an HTTPS bearer token can be imported from headers.");
	return { name, transport: "http", url: item.url, auth };
}

/** Parse mcpServers or servers. No expansion, process launches, sign-in or network access. */
export function readMcpFile(text: string): Entry[] {
	let data: unknown;
	try {
		data = JSON.parse(text);
	} catch {
		throw new Error("Choose a valid JSON file.");
	}
	const servers =
		isRecord(data) && (!("mcpServers" in data) || !("servers" in data)) && (data.mcpServers ?? data.servers);
	if (!isRecord(servers) || Object.keys(servers).length === 0)
		throw new Error("Choose a file with an mcpServers or servers object.");
	return Object.entries(servers).map(([name, value]) => entry(name, value));
}
