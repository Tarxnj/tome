import { expect, it } from "vitest";
import { resolveAzureBaseUrl } from "../src/api/azure/config.ts";
import { cloudflareStreams } from "../src/providers/cloudflare-endpoints.ts";
import { fauxProvider } from "../src/providers/faux.ts";
import { resolveHttpProxyUrlForTarget } from "../src/utils/node-http-proxy.ts";

it("defaults scheme-less all_proxy to http:// for ws/wss targets", () => {
	expect(resolveHttpProxyUrlForTarget("wss://api.example/responses", { all_proxy: "proxy.example:3128" })?.href).toBe(
		"http://proxy.example:3128/",
	);
});

it("bypasses a proxy when a wildcard matches the port", () => {
	expect(
		resolveHttpProxyUrlForTarget("http://api.example.com:8080/v1", {
			HTTP_PROXY: "http://proxy.local:3128",
			NO_PROXY: "*:8080",
		}),
	).toBeUndefined();
});

it("strips a query from the Azure v1 endpoint", () => {
	expect(
		resolveAzureBaseUrl(
			{ baseUrl: "" },
			{ azureBaseUrl: "https://res.openai.azure.com/openai/v1?api-version=2025-03-01-preview" },
		),
	).toBe("https://res.openai.azure.com/openai/v1");
});

it("resolves gateway placeholders on deferred fetch and cancellation", async () => {
	let seenFetchUrl = "";
	let seenCancelUrl = "";
	const wrapped = cloudflareStreams({
		stream: () => {
			throw new Error("unused");
		},
		streamSimple: () => {
			throw new Error("unused");
		},
		fetchDeferred: (model) => {
			seenFetchUrl = model.baseUrl;
			throw new Error("checked");
		},
		cancelDeferred: async (model) => {
			seenCancelUrl = model.baseUrl;
		},
	});
	const cfModel = {
		...fauxProvider().getModel(),
		baseUrl: "https://gw.test/{CLOUDFLARE_ACCOUNT_ID}/{CLOUDFLARE_GATEWAY_ID}/openai",
	};
	const handle = { provider: "p", modelId: "m", api: "a", id: "d1" };
	expect(() =>
		wrapped.fetchDeferred?.(cfModel, handle, {
			env: { CLOUDFLARE_ACCOUNT_ID: "acc", CLOUDFLARE_GATEWAY_ID: "gw" },
		}),
	).toThrow("checked");
	await wrapped.cancelDeferred?.(cfModel, handle, {
		env: { CLOUDFLARE_ACCOUNT_ID: "acc", CLOUDFLARE_GATEWAY_ID: "gw" },
	});
	expect(seenFetchUrl).toBe("https://gw.test/acc/gw/openai");
	expect(seenCancelUrl).toBe("https://gw.test/acc/gw/openai");
});
