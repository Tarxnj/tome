import { afterEach, expect, test, vi } from "vitest";
import { defaultProviderAuthContext } from "../src/auth/context.ts";
import { isAmbientAuthContext, withAuthEnv } from "../src/internal/auth-context.ts";
import { isAmbientProviderEnv, markAmbientProviderEnv, mergeProviderEnv } from "../src/internal/provider-env.ts";

afterEach(() => vi.unstubAllEnvs());

test("environment merging retains fallback origins only for unchanged, unoverridden values", () => {
	const ambient = markAmbientProviderEnv({ AWS_PROFILE: "selected", AWS_REGION: "us-east-1" }, ["AWS_PROFILE"]);
	expect(JSON.stringify(ambient)).toBe('{"AWS_PROFILE":"selected","AWS_REGION":"us-east-1"}');
	expect(isAmbientProviderEnv(ambient, "AWS_PROFILE")).toBe(true);
	expect(isAmbientProviderEnv(ambient, "AWS_REGION")).toBe(false);
	expect(isAmbientProviderEnv(undefined, "AWS_PROFILE")).toBe(false);
	expect(isAmbientProviderEnv({}, "AWS_PROFILE")).toBe(false);
	const preserved = mergeProviderEnv(ambient, { AWS_REGION: "eu-west-1" });
	expect(preserved).toEqual({ AWS_PROFILE: "selected", AWS_REGION: "eu-west-1" });
	expect(isAmbientProviderEnv(preserved, "AWS_PROFILE")).toBe(true);
	expect(isAmbientProviderEnv(mergeProviderEnv(ambient, undefined), "AWS_PROFILE")).toBe(true);
	expect(isAmbientProviderEnv(mergeProviderEnv(ambient, { AWS_PROFILE: "selected" }), "AWS_PROFILE")).toBe(false);
	ambient.AWS_PROFILE = "edited";
	expect(isAmbientProviderEnv(ambient, "AWS_PROFILE")).toBe(false);
	expect(isAmbientProviderEnv(mergeProviderEnv(ambient, {}), "AWS_PROFILE")).toBe(false);
	expect(mergeProviderEnv(undefined, undefined)).toBeUndefined();
	expect(mergeProviderEnv(undefined, { AWS_PROFILE: "literal" })).toEqual({ AWS_PROFILE: "literal" });
});

test("default-context provenance survives overlays and ends if its reader is replaced", async () => {
	vi.stubEnv("TOME_TEST_AUTH_ORIGIN", "ambient");
	const original = defaultProviderAuthContext(),
		derived = withAuthEnv(original, { CHOICE: "request" });
	expect(isAmbientAuthContext(original)).toBe(true);
	expect(isAmbientAuthContext(derived)).toBe(true);
	expect(await derived.env("CHOICE")).toBe("request");
	expect(await derived.env("TOME_TEST_AUTH_ORIGIN")).toBe("ambient");
	expect(await derived.fileExists("/definitely-absent-auth-origin-fixture")).toBe(false);
	original.env = async () => "custom";
	expect(isAmbientAuthContext(original)).toBe(false);
	expect(isAmbientAuthContext(derived)).toBe(false);
	expect(await derived.env("TOME_TEST_AUTH_ORIGIN")).toBe("custom");
	const custom = { env: async () => "custom", fileExists: async () => false };
	expect(isAmbientAuthContext(withAuthEnv(custom, { CHOICE: "request" }))).toBe(false);
});
