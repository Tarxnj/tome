import { Type, type Static } from "typebox";
export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

export const ENDPOINT_APIS = [
	"openai-completions",
	"openai-responses",
	"anthropic-messages",
	"google-generative-ai",
	"mistral-conversations",
] as const;
export const EndpointApiSchema = Type.Enum(ENDPOINT_APIS);
export type EndpointApi = Static<typeof EndpointApiSchema>;

const price = Type.Number({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
const tokens = Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
const endpointFields = Type.Object({
	name: Type.Optional(Type.String({ trim: true, minLength: 1, maxLength: 120 })),
	api: EndpointApiSchema,
	maxTokens: tokens,
	cost: Type.Object(
		{ input: price, output: price, cacheRead: price, cacheWrite: price },
		{ additionalProperties: false },
	),
});
const endpointModelId = Type.String({ minLength: 1, pattern: "^\\S(?:[^\\r\\n]*\\S)?$" });
export const EndpointModelSchema = Type.Object(
	{
		...endpointFields.properties,
		id: endpointModelId,
		contextWindow: tokens,
		reasoning: Type.Boolean(),
		vision: Type.Boolean(),
	},
	{ additionalProperties: false },
);
export type EndpointModel = Static<typeof EndpointModelSchema>;

// An ID alone retains the original Chat Completions settings of existing connections.
export const EndpointModelsSchema = Type.Array(Type.Union([endpointModelId, EndpointModelSchema]));
export type EndpointModels = Static<typeof EndpointModelsSchema>;

export function endpointDefaults(id: string, api: EndpointApi = "openai-completions"): EndpointModel {
	return {
		id,
		api,
		contextWindow: 128_000,
		maxTokens: 16_384,
		vision: true,
		reasoning: /r1|reason|think|o1|o3|o4|qwen3/i.test(id),
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	};
}

export const EndpointEditSchema = Type.Object(
	{
		id: Type.String({ minLength: 1 }),
		version: Type.String({ minLength: 1 }),
		model: EndpointModelSchema,
	},
	{ additionalProperties: false },
);
export type EndpointEdit = Static<typeof EndpointEditSchema>;

export const ModelOptionSchema = Type.Object({
	endpoint: Type.Optional(endpointFields),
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

export const PromptCachePreferenceSchema = Type.Object({
	retention: Type.Enum(["none", "short", "long"]),
	warm: Type.Boolean(),
});
export type PromptCachePreference = Static<typeof PromptCachePreferenceSchema>;

export const CatalogueConnectionSchema = Type.Object({
	id: Type.String(),
	provider: Type.String(),
	label: Type.String(),
	mark: Type.Union([Type.String(), Type.Null()]),
	login: Type.Enum(["oauth", "api-key", "endpoint", "env", "plugin"]),
	ready: Type.Boolean(),
	accountModels: Type.Optional(Type.Boolean()),
	promptCache: Type.Optional(
		Type.Object({
			...PromptCachePreferenceSchema.properties,
			long: Type.Boolean(),
			canWarm: Type.Boolean(),
			requests: Type.Integer({ minimum: 0 }),
			cost: price,
		}),
	),
	isDefault: Type.Boolean(),
	defaultModel: Type.Union([Type.String(), Type.Null()]),
	baseUrl: Type.Optional(Type.String()),
	endpointVersion: Type.Optional(Type.String()),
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
		"saving",
		"completed",
		"failed",
		"cancelled",
	]),
	authUrl: Type.Union([Type.String(), Type.Null()]),
	userCode: Type.Union([Type.String(), Type.Null()]),
	verificationUrl: Type.Union([Type.String(), Type.Null()]),
	promptId: Type.Union([Type.String(), Type.Null()], { default: null }),
	promptOptional: Type.Boolean({ default: false }),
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

export const OAuthSubmissionSchema = Type.Object({
	promptId: Type.String({ minLength: 1 }),
	code: Type.String(),
});
