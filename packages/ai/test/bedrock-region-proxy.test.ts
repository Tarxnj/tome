import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NodeHttp2Handler, NodeHttpHandler } from "@smithy/node-http-handler";
import { afterEach, expect, test, vi } from "vitest";
import { stream } from "../src/api/bedrock/converse-stream.ts";
import { normalizeContext } from "../src/utils/transcript.ts";
import { AMAZON_BEDROCK_MODELS } from "../src/providers/amazon-bedrock.models.ts";

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
});

const catalog = "bedrock-runtime.us-east-1.amazonaws.com";
const regional = "bedrock-runtime.eu-west-1.amazonaws.com";
const fips = "bedrock-runtime-fips.eu-west-1.amazonaws.com";
const dualstack = "bedrock-runtime.eu-west-1.api.aws";
const china = "bedrock-runtime.cn-north-1.amazonaws.com.cn";
test.each([
	{ name: "selected region", destination: regional, noProxy: regional, direct: true },
	{ name: "profile region", destination: regional, noProxy: regional, direct: true },
	{ name: "FIPS region", destination: fips, noProxy: fips, direct: true },
	{ name: "dual stack", destination: dualstack, noProxy: dualstack, direct: true },
	{ name: "SDK endpoint", destination: "override.invalid", noProxy: "override.invalid", direct: true },
	{ name: "catalog region", destination: regional, noProxy: catalog, direct: false },
	...["https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy"].map((proxy) => ({
		name: proxy,
		proxy,
		destination: regional,
		noProxy: catalog,
		direct: proxy.toLowerCase() === "http_proxy",
	})),
	{ name: "inference profile ARN", destination: china, noProxy: china, direct: true },
	{ name: "custom endpoint", destination: "gateway.invalid", noProxy: "gateway.invalid", direct: true },
])("Bedrock checks NO_PROXY against the SDK destination for $name", async (example) => {
	const { name, destination, noProxy, direct } = example;
	const proxy = "proxy" in example ? example.proxy : "HTTPS_PROXY";
	for (const key of Object.keys(process.env))
		if (key.startsWith("AWS_") || /^(?:https?|all|no)_proxy$/i.test(key)) vi.stubEnv(key, undefined);
	vi.stubEnv("AWS_EC2_METADATA_DISABLED", "true");
	const dir = await mkdtemp(join(tmpdir(), "bedrock-route-"));
	try {
		const config = join(dir, "config");
		await writeFile(config, "[profile fixture]\nregion = eu-west-1\n");
		vi.stubEnv("AWS_CONFIG_FILE", config);
		vi.stubEnv("AWS_SHARED_CREDENTIALS_FILE", join(dir, "no-credentials"));
		if (name === "FIPS region") vi.stubEnv("AWS_USE_FIPS_ENDPOINT", "true");
		if (name === "dual stack") vi.stubEnv("AWS_USE_DUALSTACK_ENDPOINT", "true");
		if (name === "SDK endpoint") vi.stubEnv("AWS_ENDPOINT_URL", "https://override.invalid");
		const http = vi.spyOn(NodeHttpHandler.prototype, "handle").mockRejectedValue(new Error("proxy"));
		const http2 = vi.spyOn(NodeHttp2Handler.prototype, "handle").mockRejectedValue(new Error("direct"));
		const [base] = Object.values(AMAZON_BEDROCK_MODELS);
		if (!base) throw new Error("Missing Bedrock model");
		const result = await stream(
			{
				...base,
				id:
					name === "inference profile ARN"
						? "arn:aws-cn:bedrock:cn-north-1:123:inference-profile/fixture"
						: "fixture",
				baseUrl: `https://${name === "custom endpoint" ? destination : catalog}`,
			},
			normalizeContext({ messages: [{ role: "user", content: "hello", timestamp: 0 }] }),
			{
				...(name === "profile region" ? { profile: "fixture" } : { region: "eu-west-1" }),
				env: { AWS_BEDROCK_SKIP_AUTH: "1", [proxy]: "http://127.0.0.1:3128", NO_PROXY: noProxy },
				maxRetries: 0,
			},
		).result();
		expect(http.mock.calls[0]?.[0].hostname ?? http2.mock.calls[0]?.[0].hostname, result.errorMessage).toBe(
			destination,
		);
		expect(result.errorMessage).toContain(direct ? "direct" : "proxy");
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});
