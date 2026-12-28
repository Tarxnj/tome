import { bedrockConverseStreamApi } from "../api/bedrock/converse-stream.lazy.ts";
import type { ApiKeyAuth } from "../auth/auth-provider.ts";
import { isAmbientAuthContext } from "../internal/auth-context.ts";
import { BEDROCK_ROLE_ENV_KEYS, bedrockRoleScope } from "../internal/bedrock-auth.ts";
import { markAmbientProviderEnv } from "../internal/provider-env.ts";
import { createProvider, type Provider } from "../model-registry.ts";
import type { ProviderEnv } from "../types.ts";
import { AMAZON_BEDROCK_MODELS } from "./amazon-bedrock.models.ts";

const credentialEnvKeys = [
	"AWS_BEARER_TOKEN_BEDROCK",
	"AWS_PROFILE",
	"AWS_ACCESS_KEY_ID",
	"AWS_SECRET_ACCESS_KEY",
	"AWS_SESSION_TOKEN",
	...BEDROCK_ROLE_ENV_KEYS,
] as const;

const auth: ApiKeyAuth = {
	name: "AWS credentials or bearer token",
	async login(interaction) {
		interaction.signal.throwIfAborted();
		const method = await interaction.prompt({
			type: "select",
			message: "Select Amazon Bedrock authentication method:",
			options: [
				{ id: "bearer-token", label: "Bearer token" },
				{ id: "aws-profile", label: "AWS profile" },
				{ id: "credential-chain", label: "Existing AWS credential chain" },
			],
		});
		interaction.signal.throwIfAborted();
		if (method === "bearer-token")
			return {
				type: "api_key",
				key: await interaction.prompt({ type: "secret", message: "Enter Amazon Bedrock bearer token" }),
			};
		interaction.notify({
			type: "info",
			message: "Amazon Bedrock supports AWS profiles, IAM credentials, and role-based credentials.",
			links: [
				{
					label: "AWS credential provider chain",
					url: "https://docs.aws.amazon.com/sdkref/latest/guide/standardized-credentials.html",
				},
			],
		});
		if (method === "aws-profile")
			return {
				type: "api_key",
				env: { AWS_PROFILE: await interaction.prompt({ type: "text", message: "Enter AWS profile name" }) },
			};
		if (method !== "credential-chain") throw new Error(`Unknown Amazon Bedrock auth method: ${method}`);
		await interaction.prompt({ type: "text", message: "Configure AWS credentials, then press Enter to continue" });
		return { type: "api_key" };
	},
	async resolve({ ctx, credential, requestEnv, signal }) {
		const scopedEnv =
			requestEnv && credentialEnvKeys.some((name) => Object.hasOwn(requestEnv, name)) ? requestEnv : undefined;
		const read = async (name: string) => {
			signal.throwIfAborted();
			const value = scopedEnv ? scopedEnv[name] : await ctx.env(name);
			signal.throwIfAborted();
			return value;
		};
		if (credential?.key)
			return {
				auth: { apiKey: credential.key },
				...(credential.env !== undefined && { env: credential.env }),
				source: "stored credential",
			};
		const configuration: ProviderEnv = { ...credential?.env };
		if (scopedEnv) for (const name of credentialEnvKeys) delete configuration[name];
		const storedProfile = scopedEnv ? undefined : credential?.env?.AWS_PROFILE;
		const bearerToken = storedProfile ? undefined : await read("AWS_BEARER_TOKEN_BEDROCK");
		if (bearerToken)
			return {
				auth: {},
				env: { ...configuration, AWS_BEARER_TOKEN_BEDROCK: bearerToken },
				source: "AWS_BEARER_TOKEN_BEDROCK",
			};
		delete configuration.AWS_BEARER_TOKEN_BEDROCK;
		const profile = storedProfile || (await read("AWS_PROFILE"));
		if (profile) {
			const env = { ...configuration, AWS_PROFILE: profile };
			if (!scopedEnv && !storedProfile && isAmbientAuthContext(ctx)) markAmbientProviderEnv(env, ["AWS_PROFILE"]);
			return {
				auth: {},
				env,
				source: storedProfile ? "stored credential" : "AWS_PROFILE",
			};
		}
		const accessKeyId = await read("AWS_ACCESS_KEY_ID");
		const secretAccessKey = accessKeyId ? await read("AWS_SECRET_ACCESS_KEY") : undefined;
		if (accessKeyId && secretAccessKey) {
			const sessionToken = await read("AWS_SESSION_TOKEN");
			return {
				auth: {},
				env: {
					...configuration,
					AWS_ACCESS_KEY_ID: accessKeyId,
					AWS_SECRET_ACCESS_KEY: secretAccessKey,
					AWS_SESSION_TOKEN: sessionToken ?? "",
				},
				source: "AWS access keys",
			};
		}
		const roleEnv: ProviderEnv = {};
		for (const name of BEDROCK_ROLE_ENV_KEYS) roleEnv[name] = (await read(name)) ?? "";
		const role = bedrockRoleScope(roleEnv);
		if (role) {
			const {
				AWS_PROFILE: _profile,
				AWS_ACCESS_KEY_ID: _accessKey,
				AWS_SECRET_ACCESS_KEY: _secretKey,
				AWS_SESSION_TOKEN: _session,
				...roleConfiguration
			} = configuration;
			return {
				auth: {},
				env: { ...roleConfiguration, ...roleEnv },
				source: role.type === "container" ? "ECS task role" : "web identity token",
			};
		}
		if (scopedEnv) throw new Error("Request-scoped Bedrock credentials are incomplete");
		if (credential && credential.key === undefined)
			return { auth: {}, ...(credential.env !== undefined && { env: credential.env }), source: "stored credential" };
		return undefined;
	},
};
export function amazonBedrockProvider(): Provider<"bedrock-converse-stream"> {
	return createProvider({
		id: "amazon-bedrock",
		name: "Amazon Bedrock",
		models: Object.values(AMAZON_BEDROCK_MODELS),
		api: bedrockConverseStreamApi(),
		auth: { apiKey: auth },
	});
}
