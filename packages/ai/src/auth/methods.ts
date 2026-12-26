import type { ApiKeyAuth, OAuthAuth } from "./auth-provider.ts";
export function envApiKeyAuth(name: string, envVars: readonly string[]): ApiKeyAuth {
	return {
		name,
		async login(interaction) {
			interaction.signal.throwIfAborted();
			const key = await interaction.prompt({ type: "secret", message: `Enter ${name}` });
			interaction.signal.throwIfAborted();
			return { type: "api_key", key };
		},
		async resolve({ ctx, credential, signal }) {
			signal.throwIfAborted();
			if (credential?.key)
				return {
					auth: { apiKey: credential.key },
					...(credential.env !== undefined && { env: credential.env }),
					source: "stored credential",
				};
			for (const variable of envVars) {
				const key = await ctx.env(variable);
				signal.throwIfAborted();
				if (key) return { auth: { apiKey: key }, source: variable };
			}
			return undefined;
		},
	};
}
export function lazyOAuth(input: {
	name: string;
	isSubscription?: boolean;
	loginLabel?: string;
	signedInLabel?: string;
	load: () => Promise<OAuthAuth>;
}): OAuthAuth {
	let loaded: Promise<OAuthAuth> | undefined;
	const get = () => {
		if (loaded !== undefined) return loaded;
		const pending = Promise.resolve()
			.then(() => input.load())
			.catch((error: unknown) => {
				if (loaded === pending) loaded = undefined;
				throw error;
			});
		loaded = pending;
		return pending;
	};
	return {
		name: input.name,
		...(input.isSubscription !== undefined && { isSubscription: input.isSubscription }),
		...(input.loginLabel !== undefined && { loginLabel: input.loginLabel }),
		...(input.signedInLabel !== undefined && { signedInLabel: input.signedInLabel }),
		login: async (interaction, options) => (await get()).login(interaction, options),
		refresh: async (credential, signal) => (await get()).refresh(credential, signal),
		toAuth: async (credential) => (await get()).toAuth(credential),
	};
}
