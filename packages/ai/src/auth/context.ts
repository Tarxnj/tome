import type { AuthContext } from "./auth-provider.ts";
import { ambientAuthContext } from "../internal/auth-context.ts";
export function defaultProviderAuthContext(): AuthContext {
	const context: AuthContext = {
		async env(name) {
			const value = globalThis.process?.env?.[name];
			return typeof value === "string" && value.trim() ? value : undefined;
		},
		async fileExists(path) {
			try {
				const node = globalThis.process;
				if (!node?.getBuiltinModule) return false;
				const { access } = node.getBuiltinModule("node:fs/promises");
				let resolved = path;
				if (path === "~" || path.startsWith("~/") || path.startsWith("~\\")) {
					const os = node.getBuiltinModule("node:os");
					resolved = os.homedir() + path.slice(1);
				}
				await access(resolved);
				return true;
			} catch {
				return false;
			}
		},
	};
	return ambientAuthContext(context);
}
