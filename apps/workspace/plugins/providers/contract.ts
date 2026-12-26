import { Type, type Static } from "typebox";
export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

export const ModelOptionSchema = Type.Object({
	id: Type.String(),
	note: Type.Optional(Type.String()),
	label: Type.String(),
	provider: Type.String(),
	vendor: Type.String(),
	reasoning: Type.Boolean(),
	efforts: Type.Array(Type.Enum(THINKING_LEVELS)),
	defaultEffort: Type.Union([Type.Enum(THINKING_LEVELS), Type.Null()]),
	contextWindow: Type.Number(),
	vision: Type.Boolean(),
});
export type ModelOption = Static<typeof ModelOptionSchema>;

export const CatalogueConnectionSchema = Type.Object({
	id: Type.String(),
	provider: Type.String(),
	label: Type.String(),
	mark: Type.Union([Type.String(), Type.Null()]),
	login: Type.Enum(["oauth", "api-key", "endpoint", "env"]),
	ready: Type.Boolean(),
	accountModels: Type.Optional(Type.Boolean()),
	isDefault: Type.Boolean(),
	defaultModel: Type.Union([Type.String(), Type.Null()]),
	baseUrl: Type.Optional(Type.String()),
	error: Type.Optional(Type.String()),
	models: Type.Array(ModelOptionSchema),
	specialists: Type.Optional(
		Type.Object({ image: Type.Integer({ minimum: 0 }), classifier: Type.Integer({ minimum: 0 }) }),
	),
});
export type CatalogueConnection = Static<typeof CatalogueConnectionSchema>;

export const ModelCatalogueSchema = Type.Object({
	connections: Type.Array(CatalogueConnectionSchema),
	defaultProvider: Type.Union([Type.String(), Type.Null()]),
	defaultModel: Type.Union([Type.String(), Type.Null()]),
	defaultThinking: Type.Enum(THINKING_LEVELS),
	needsSetup: Type.Boolean(),
});
export type ModelCatalogue = Static<typeof ModelCatalogueSchema>;
export type ModelDefaults = Pick<ModelCatalogue, "defaultProvider" | "defaultModel" | "defaultThinking">;

export const OAuthSessionStateSchema = Type.Object({
	revision: Type.Integer({ minimum: 0 }),
	id: Type.String(),
	provider: Type.String(),
	status: Type.Enum([
		"starting",
		"waiting_browser",
		"waiting_code",
		"waiting_device",
		"completed",
		"failed",
		"cancelled",
	]),
	authUrl: Type.Union([Type.String(), Type.Null()]),
	userCode: Type.Union([Type.String(), Type.Null()]),
	verificationUrl: Type.Union([Type.String(), Type.Null()]),
	promptType: Type.Union([Type.Enum(["text", "secret", "manual_code", "select"]), Type.Null()]),
	promptMessage: Type.Union([Type.String(), Type.Null()]),
	promptPlaceholder: Type.Union([Type.String(), Type.Null()]),
	promptOptions: Type.Union([
		Type.Array(
			Type.Object({
				id: Type.String(),
				label: Type.String(),
				description: Type.Optional(Type.String()),
			}),
		),
		Type.Null(),
	]),
	error: Type.Union([Type.String(), Type.Null()]),
	createdAt: Type.String(),
	expiresAt: Type.String(),
});

export type OAuthSessionState = Static<typeof OAuthSessionStateSchema>;
