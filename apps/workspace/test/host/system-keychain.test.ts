import { expect, it, vi } from "vitest";
import { systemKeychain } from "../../src/storage/system-keychain.js";

const records = vi.hoisted(() => new Map<string, string>());
vi.mock("node:module", async (original) => {
	const api = await original<typeof import("node:module")>();
	return {
		...api,
		createRequire: () => (id: string) => {
			expect(id).toBe("@napi-rs/keyring");
			class Store {
				#account: string;
				constructor(service: string, account: string, configuration: unknown) {
					expect(service).toBe("tome.workspace");
					expect(configuration).toEqual({ linux: { store: "secret-service" } });
					this.#account = account;
				}
				getPassword() {
					return records.get(this.#account) ?? null;
				}
				setPassword(key: string) {
					records.set(this.#account, key);
				}
				deletePassword() {
					return records.delete(this.#account);
				}
			}
			return { Entry: Store, AsyncEntry: Store };
		},
	};
});
it("loads the OS binding only for a keychain workspace and shares a persistent identity across startup and UI", async () => {
	const key = systemKeychain("workspace-1");
	expect(key.read()).toBeNull();
	await key.put("test credential");
	expect(await key.get()).toBe("test credential");
	expect(systemKeychain("workspace-1").read()).toBe("test credential");
	expect(await systemKeychain("workspace-2").get()).toBeNull();
	await key.remove();
	expect(key.read()).toBeNull();
});
