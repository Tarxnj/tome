import { McpClientIdSchema, McpAuthenticationSchema, mcpCredentialFields } from "@tome/mcp/config";
export {
	readMcpFile,
	mcpSignInCode,
	mcpEndpointProblem,
	isMcpVariableName,
	type McpAuthentication,
	type McpFileServer,
} from "@tome/mcp/config";
import { Format } from "typebox/format";
import { Type, type Static } from "typebox";

Format.Set("tome-url", (value) => URL.canParse(value));

function httpUrl(value: string) {
	const url = URL.parse(value);
	return url?.protocol === "https:" || url?.protocol === "http:" ? url : undefined;
}

export function parseServiceUrl(value: string) {
	const url = httpUrl(value);
	return url && !url.username && !url.password ? url : undefined;
}

Format.Set("tome-http-url", (value) => !!httpUrl(value));
Format.Set("tome-service-url", (value) => !!parseServiceUrl(value));

export const ServiceUrlSchema = Type.String({ trim: true, format: "tome-service-url" });

export const ChatHandoffSchema = Type.Object({ text: Type.String(), digest: Type.String(), readOnly: Type.Boolean() });
export type ChatHandoff = Static<typeof ChatHandoffSchema>;

export const RemoteActivitySchema = Type.Array(
	Type.Object(
		{
			id: Type.String({ pattern: "^[0-9a-f]{16}$" }),
			name: Type.String({ maxLength: 160 }),
			status: Type.Enum(["preparing", "running", "waiting_approval", "done", "error", "denied", "cancelled"]),
		},
		{ additionalProperties: false },
	),
	{ maxItems: 40 },
);
export const RemoteTaskSchema = Type.Union([
	Type.Object(
		{
			action: Type.Literal("copy"),
			channelId: Type.String({ minLength: 1, maxLength: 128 }),
			digest: Type.String({ pattern: "^[0-9a-f]{64}$" }),
			agentId: Type.Optional(Type.String({ maxLength: 128 })),
		},
		{ additionalProperties: false },
	),
	Type.Object(
		{
			action: Type.Literal("send"),
			watch: Type.Optional(Type.Boolean()),
			task: Type.String({ trim: true, minLength: 1, maxLength: 8000 }),
		},
		{ additionalProperties: false },
	),
	Type.Object(
		{ action: Type.Enum(["status", "cancel"]), taskId: Type.String({ trim: true, minLength: 1, maxLength: 512 }) },
		{ additionalProperties: false },
	),
]);
export type RemoteTaskRequest = Static<typeof RemoteTaskSchema>;
export const RemoteTaskResultSchema = Type.Object({
	activity: Type.Optional(RemoteActivitySchema),
	peerName: Type.String(),
	state: Type.String(),
	taskId: Type.Optional(Type.String()),
	output: Type.String(),
});
export type RemoteTaskResult = Static<typeof RemoteTaskResultSchema>;

export const A2aPeerConfigSchema = Type.Object({
	id: Type.String(),
	slug: Type.String(),
	name: Type.String(),
	url: Type.String(),
	description: Type.String(),
	hasAuthToken: Type.Boolean(),
	enabled: Type.Boolean(),
	skills: Type.Array(Type.Object({ id: Type.String(), name: Type.String(), description: Type.String() })),
	status: Type.Enum(["connected", "disconnected", "error"]),
	lastError: Type.Union([Type.String(), Type.Null()]),
	createdAt: Type.String(),
	updatedAt: Type.String(),
});
export type A2aPeerConfig = Static<typeof A2aPeerConfigSchema>;

export const CreateA2aPeerSchema = Type.Object({
	name: Type.String({ trim: true, minLength: 1, maxLength: 80 }),
	url: Type.String({ trim: true, format: "tome-service-url", maxLength: 500 }),
	authToken: Type.Optional(Type.String({ maxLength: 1000 })),
});

export type CreateA2aPeerInput = Static<typeof CreateA2aPeerSchema>;

const stdioEndpoint = Type.Object({
	transport: Type.Literal("stdio"),
	command: Type.String({ trim: true, minLength: 1 }),
	cwd: Type.Optional(Type.String({ minLength: 1, pattern: "^[^\\r\\n\\u0000]+$" })),
	url: Type.Null({ default: null }),
});
const httpEndpoint = Type.Object({
	transport: Type.Literal("http"),
	url: Type.String({ trim: true, format: "tome-http-url" }),
	command: Type.Null({ default: null }),
});
export const McpEndpointSchema = Type.Union([stdioEndpoint, httpEndpoint]);
export type McpEndpoint = Static<typeof McpEndpointSchema>;

export const McpServerConfigSchema = Type.Intersect([
	McpEndpointSchema,
	Type.Object({
		retryAt: Type.Optional(Type.String()),
		reenterAddress: Type.Optional(Type.Boolean()),
		context: Type.Optional(Type.Object({ resources: Type.Boolean(), prompts: Type.Boolean() })),
		browserSignIn: Type.Optional(Type.Boolean()),
		signInRequired: Type.Optional(Type.Boolean()),
		clientSetup: Type.Optional(Type.Enum(["required", "saved"])),
		signedIn: Type.Optional(Type.Boolean()),
		usesAccessToken: Type.Optional(Type.Boolean()),
		googleSignIn: Type.Optional(Type.Boolean()),
		gmailCompose: Type.Optional(Type.Boolean()),
		id: Type.String(),
		slug: Type.String(),
		name: Type.String(),
		args: Type.Array(Type.String()),
		env: Type.Record(Type.String(), Type.String()),
		enabled: Type.Boolean(),
		agentIds: Type.Array(Type.String()),
		tools: Type.Array(Type.Object({ name: Type.String(), description: Type.String() })),
		status: Type.Enum(["disconnected", "connecting", "connected", "error"]),
		lastError: Type.Union([Type.String(), Type.Null()]),
		createdAt: Type.String(),
		updatedAt: Type.String(),
	}),
]);
export type McpServerConfig = Static<typeof McpServerConfigSchema>;

export function canUseApp(
	agent: { id: string; profileId?: string },
	row: Pick<McpServerConfig, "enabled" | "agentIds">,
) {
	return (
		row.enabled &&
		(!row.agentIds.length ||
			(row.agentIds.includes(agent.id) && (!agent.profileId || row.agentIds.includes(agent.profileId))))
	);
}

const appContextId = Type.String({ minLength: 1, maxLength: 160 });
export const APP_CONTEXT_ADDRESS_LIMIT = 8192;
const label = Type.String({ minLength: 1, maxLength: APP_CONTEXT_ADDRESS_LIMIT });
export const AppContextRequestSchema = Type.Union([
	Type.Object({ channelId: appContextId, action: Type.Literal("list") }),
	Type.Object({ channelId: appContextId, action: Type.Literal("resource"), uri: label }),
	Type.Object({
		channelId: appContextId,
		action: Type.Literal("prompt"),
		name: label,
		arguments: Type.Record(Type.String(), Type.String(), { default: {} }),
	}),
]);
export type AppContextRequest = Static<typeof AppContextRequestSchema>;
const named = { name: Type.String(), description: Type.Optional(Type.String()) };
export const AppCatalogSchema = Type.Object({
	resources: Type.Array(Type.Object({ ...named, uri: Type.String() })),
	resourceTemplates: Type.Array(Type.Object({ ...named, uriTemplate: Type.String() }), { default: [] }),
	prompts: Type.Array(
		Type.Object({
			...named,
			arguments: Type.Optional(Type.Array(Type.Object({ ...named, required: Type.Optional(Type.Boolean()) }))),
		}),
	),
});
export type AppCatalog = Static<typeof AppCatalogSchema>;

export const AppRegistrationSchema = Type.Object(
	{
		clientId: McpClientIdSchema,
		clientSecret: Type.Optional(Type.String({ trim: true, minLength: 1, maxLength: 4096, pattern: "^[!-~]+$" })),
	},
	{ additionalProperties: false },
);

export type AppRegistration = Static<typeof AppRegistrationSchema>;

export const ChangeAppAuthenticationSchema = Type.Union([
	McpAuthenticationSchema,
	Type.Object(
		{ method: Type.Literal("registration"), client: AppRegistrationSchema },
		{ additionalProperties: false },
	),
]);
export type ChangeAppAuthentication = Static<typeof ChangeAppAuthenticationSchema>;

const connectionFields = {
	name: Type.String({ trim: true, minLength: 1, maxLength: 80 }),
	args: Type.Array(Type.String(), { default: [] }),
	...mcpCredentialFields,
	browserSignIn: Type.Optional(Type.Boolean()),
	gmailCompose: Type.Optional(Type.Boolean()),
	env: Type.Record(Type.String(), Type.String(), { default: {} }),
	agentIds: Type.Array(Type.String(), { default: [] }),
};
export const CreateMcpServerSchema = Type.Union([
	Type.Object({ ...connectionFields, ...stdioEndpoint.properties }),
	Type.Object({
		...connectionFields,
		...httpEndpoint.properties,
		url: ServiceUrlSchema,
		cwd: Type.Optional(Type.Never()),
	}),
]);

export type CreateMcpServerInput = Static<typeof CreateMcpServerSchema>;

export const ConfigureAppSchema = Type.Object(
	{
		updatedAt: Type.String({ minLength: 1, maxLength: 64 }),
		connection: CreateMcpServerSchema,
	},
	{ additionalProperties: false },
);
export type ConfigureApp = Static<typeof ConfigureAppSchema>;

export function sameAppEndpoint(previous: McpEndpoint & { args: string[] }, next: McpEndpoint & { args: string[] }) {
	if (previous.transport === "http") return next.transport === "http" && previous.url === next.url;
	return (
		next.transport === "stdio" &&
		previous.command === next.command &&
		previous.cwd === next.cwd &&
		previous.args.length === next.args.length &&
		previous.args.every((arg, i) => arg === next.args[i])
	);
}
