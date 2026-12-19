import { Type, type Static } from "typebox";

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
	url: Type.String({ trim: true, format: "tome-url", maxLength: 500 }),
	authToken: Type.Optional(Type.String({ maxLength: 1000 })),
});

export type CreateA2aPeerInput = Static<typeof CreateA2aPeerSchema>;

const stdioEndpoint = Type.Object({
	transport: Type.Literal("stdio"),
	command: Type.String({ trim: true, minLength: 1 }),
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
		browserSignIn: Type.Optional(Type.Boolean()),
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
		status: Type.Enum(["disconnected", "connected", "error"]),
		lastError: Type.Union([Type.String(), Type.Null()]),
		createdAt: Type.String(),
		updatedAt: Type.String(),
	}),
]);
export type McpServerConfig = Static<typeof McpServerConfigSchema>;

const connectionFields = {
	name: Type.String({ trim: true, minLength: 1, maxLength: 80 }),
	args: Type.Array(Type.String(), { default: [] }),
	bearerToken: Type.Optional(Type.String({ trim: true, maxLength: 8192 })),
	browserSignIn: Type.Optional(Type.Boolean()),
	gmailCompose: Type.Optional(Type.Boolean()),
	env: Type.Record(Type.String(), Type.String(), { default: {} }),
	agentIds: Type.Array(Type.String(), { default: [] }),
};
export const CreateMcpServerSchema = Type.Union([
	Type.Object({ ...connectionFields, ...stdioEndpoint.properties }),
	Type.Object({ ...connectionFields, ...httpEndpoint.properties }),
]);

export type CreateMcpServerInput = Static<typeof CreateMcpServerSchema>;
