import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";

afterEach(() => vi.unstubAllEnvs());

test("Vertex discovers the default credentials file and caches its availability", async () => {
	const directory = await mkdtemp(join(tmpdir(), "tome-default-credentials-"));
	const folder = join(directory, ".config", "gcloud"),
		file = join(folder, "application_default_credentials.json");
	vi.stubEnv("HOME", directory);
	vi.stubEnv("USERPROFILE", directory);
	vi.stubEnv("GOOGLE_APPLICATION_CREDENTIALS", "");
	vi.stubEnv("GOOGLE_CLOUD_API_KEY", "");
	vi.resetModules();
	try {
		await mkdir(folder, { recursive: true });
		await writeFile(file, "{}");
		const { getEnvApiKey } = await import("../src/env-api-keys.ts");
		const project = { GOOGLE_CLOUD_PROJECT: "offline-project", GOOGLE_CLOUD_LOCATION: "offline-location" };
		expect(getEnvApiKey("google-vertex", project)).toBe("<authenticated>");
		await rm(file);
		expect(getEnvApiKey("google-vertex", project)).toBe("<authenticated>");
		expect(getEnvApiKey("google-vertex", { ...project, GOOGLE_APPLICATION_CREDENTIALS: file })).toBeUndefined();
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});
