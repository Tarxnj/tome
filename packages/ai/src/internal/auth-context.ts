import type { AuthContext } from "../auth/auth-provider.ts";
import type { ProviderEnv } from "../types.ts";

const ambientContexts = new WeakMap<AuthContext, { read: AuthContext["env"]; parent?: AuthContext }>();
export function ambientAuthContext(context: AuthContext, parent?: AuthContext): AuthContext {
	ambientContexts.set(context, { read: context.env, ...(parent && { parent }) });
	return context;
}
export function isAmbientAuthContext(context: AuthContext): boolean {
	const origin = ambientContexts.get(context);
	return (
		origin !== undefined &&
		origin.read === context.env &&
		(origin.parent === undefined || isAmbientAuthContext(origin.parent))
	);
}
export function withAuthEnv(context: AuthContext, env: ProviderEnv): AuthContext {
	const derived: AuthContext = {
		env: async (name) => env[name] || (await context.env(name)),
		fileExists: (path) => context.fileExists(path),
	};
	return isAmbientAuthContext(context) ? ambientAuthContext(derived, context) : derived;
}
