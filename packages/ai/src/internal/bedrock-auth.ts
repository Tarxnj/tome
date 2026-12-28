import type { BedrockOptions } from "../api/shared/options.ts";
import type { ProviderEnv } from "../types.ts";

export function bedrockAuthOptions({
	profile,
	bearerToken,
	apiKey,
	env,
}: Pick<BedrockOptions, "profile" | "bearerToken" | "apiKey" | "env">) {
	if (profile !== undefined && !profile.trim()) throw new Error("Bedrock profile cannot be empty");
	if (bearerToken !== undefined && !bearerToken.trim()) throw new Error("Bedrock bearer token cannot be empty");
	return {
		apiKey: bearerToken ?? apiKey,
		env: profile === undefined ? env : { ...env, AWS_PROFILE: profile },
	};
}

export const BEDROCK_ROLE_ENV_KEYS = [
	"AWS_CONTAINER_CREDENTIALS_RELATIVE_URI",
	"AWS_CONTAINER_CREDENTIALS_FULL_URI",
	"AWS_CONTAINER_AUTHORIZATION_TOKEN",
	"AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE",
	"AWS_WEB_IDENTITY_TOKEN_FILE",
	"AWS_ROLE_ARN",
	"AWS_ROLE_SESSION_NAME",
] as const;

export function bedrockRoleScope(env: ProviderEnv | undefined) {
	const relativeUri = env?.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI ?? "",
		fullUri = env?.AWS_CONTAINER_CREDENTIALS_FULL_URI ?? "",
		authorizationToken = env?.AWS_CONTAINER_AUTHORIZATION_TOKEN ?? "",
		authorizationTokenFile = env?.AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE ?? "";
	if (relativeUri || fullUri || authorizationToken || authorizationTokenFile) {
		if (!relativeUri && !fullUri) throw new Error("Bedrock container credentials require a full or relative URI");
		return { type: "container" as const, relativeUri, fullUri, authorizationToken, authorizationTokenFile };
	}
	const tokenFile = env?.AWS_WEB_IDENTITY_TOKEN_FILE ?? "",
		roleArn = env?.AWS_ROLE_ARN ?? "",
		sessionName = env?.AWS_ROLE_SESSION_NAME ?? "";
	if (tokenFile || roleArn || sessionName) {
		if (!tokenFile || !roleArn)
			throw new Error("Bedrock web identity requires AWS_ROLE_ARN and AWS_WEB_IDENTITY_TOKEN_FILE");
		return { type: "web-identity" as const, tokenFile, roleArn, sessionName };
	}
	return undefined;
}
