import { createRequire } from "node:module";

const load = createRequire(import.meta.url);
const service = "tome.workspace";
const options = { linux: { store: "secret-service" } } as const;

export function systemKeychain(account: string) {
	// Headless installations can keep using a private file without loading native code.
	const { Entry, AsyncEntry }: typeof import("@napi-rs/keyring") = load("@napi-rs/keyring");
	return {
		read: () => new Entry(service, account, options).getPassword(),
		get: () => new AsyncEntry(service, account, options).getPassword(),
		put: (key: string) => new AsyncEntry(service, account, options).setPassword(key),
		remove: () => new AsyncEntry(service, account, options).deletePassword(),
	};
}
