import { observeResponse, ResponseObserverError } from "../../internal/stream-cleanup.ts";
import { raceWithAbortSignal } from "../../utils/abort.ts";
import { retryLimit } from "../../utils/retry.ts";
import { getClientVersion } from "../../utils/client-identity.ts";
import {
	type BedrockRuntimeClientConfig,
	BedrockRuntimeClient,
	type ConverseStreamCommand,
} from "@aws-sdk/client-bedrock-runtime";
import { defaultProvider } from "@aws-sdk/credential-provider-node";
import { fromHttp } from "@aws-sdk/credential-provider-http";
import { fromIni } from "@aws-sdk/credential-provider-ini";
import { fromTokenFile } from "@aws-sdk/credential-provider-web-identity";
import { NodeHttpHandler } from "@smithy/node-http-handler";
import type { BuildMiddleware, DeserializeMiddleware, HttpResponse, MetadataBearer } from "@smithy/types";
import { HttpProxyAgent } from "http-proxy-agent";
import { HttpsProxyAgent } from "https-proxy-agent";
import type { Agent } from "node:https";
import { isRecord } from "../../internal/is-record.ts";
import { bedrockAuthOptions, bedrockRoleScope } from "../../internal/bedrock-auth.ts";
import { isAmbientProviderEnv } from "../../internal/provider-env.ts";
import type { Model } from "../../types.ts";
import { providerHeadersToRecord } from "../../utils/headers.ts";
import { resolveHttpProxyUrlForTarget } from "../../utils/node-http-proxy.ts";
import { getProviderEnvValue } from "../../utils/provider-env.ts";
import { uuidv7 } from "../../utils/uuid.ts";
import type { BedrockOptions } from "../shared/options.ts";
function endpointRegion(baseUrl: string): string | undefined {
	try {
		return /^bedrock-runtime(?:-fips)?\.([a-z0-9-]+)\.amazonaws\.com(?:\.cn)?$/.exec(
			new URL(baseUrl).hostname.toLowerCase(),
		)?.[1];
	} catch {
		return undefined;
	}
}
function proxyHandler(proxy: URL): NodeHttpHandler {
	return new NodeHttpHandler({
		httpAgent: new HttpProxyAgent(proxy),
		httpsAgent: new HttpsProxyAgent(proxy) as unknown as Agent,
	});
}
async function regionalEndpoint({ config }: BedrockRuntimeClient) {
	const configured = await config.serviceConfiguredEndpoint?.();
	if (configured) return configured;
	return config.endpointProvider({
		Region: await config.region(),
		UseDualStack: await config.useDualstackEndpoint(),
		UseFIPS: await config.useFipsEndpoint(),
	}).url;
}
function configuration(model: Model<"bedrock-converse-stream">, options: BedrockOptions) {
	let prepare: ((client: BedrockRuntimeClient, signal: AbortSignal) => Promise<void>) | undefined;
	const selected = bedrockAuthOptions(options);
	const env = (key: string) => getProviderEnvValue(key, options.env),
		explicitProfile = selected.env?.AWS_PROFILE;
	const strictProfile = isAmbientProviderEnv(selected.env, "AWS_PROFILE") ? undefined : explicitProfile;
	const scopedKeys = Boolean(options.env?.AWS_ACCESS_KEY_ID && options.env.AWS_SECRET_ACCESS_KEY);
	const skipAuth = env("AWS_BEDROCK_SKIP_AUTH") === "1",
		explicitToken = selected.apiKey || options.env?.AWS_BEARER_TOKEN_BEDROCK;
	const role = skipAuth || explicitProfile || scopedKeys || explicitToken ? undefined : bedrockRoleScope(options.env);
	const configuredRegion = options.region || env("AWS_REGION") || env("AWS_DEFAULT_REGION");
	const profile = explicitProfile || (scopedKeys || role ? undefined : env("AWS_PROFILE"));
	const hasProfile = Boolean(profile);
	const arnRegion =
		typeof process !== "undefined" && process.versions?.node
			? /^arn:aws(?:-[a-z0-9-]+)?:bedrock:([a-z0-9-]+):/.exec(model.id)?.[1]
			: undefined;
	const fromEndpoint = endpointRegion(model.baseUrl),
		explicitEndpoint = !fromEndpoint || (!arnRegion && !configuredRegion && !hasProfile);
	const identity = options.identity,
		agentMode = identity?.userAgent ?? "detailed";
	const config: BedrockRuntimeClientConfig = {
		...(profile !== undefined && { profile }),
		...(options.maxRetries !== undefined && { maxAttempts: retryLimit(options.maxRetries) + 1 }),
		customUserAgent:
			typeof agentMode === "object"
				? agentMode.custom
				: agentMode === "short"
					? [["tome"]]
					: [["tome", getClientVersion(identity)]],
		...(explicitEndpoint ? { endpoint: model.baseUrl } : {}),
	};
	const token =
		explicitToken || (!explicitProfile && !scopedKeys && !role ? env("AWS_BEARER_TOKEN_BEDROCK") : undefined);
	if (typeof process !== "undefined" && process.versions?.node) {
		const region =
			arnRegion ||
			configuredRegion ||
			(explicitEndpoint ? fromEndpoint : undefined) ||
			(!hasProfile ? "us-east-1" : undefined);
		if (region) config.region = region;
		if (skipAuth) config.credentials = { accessKeyId: "dummy-access-key", secretAccessKey: "dummy-secret-key" };
		const accessKeyId = env("AWS_ACCESS_KEY_ID"),
			secretAccessKey = env("AWS_SECRET_ACCESS_KEY"),
			sessionToken = scopedKeys ? options.env?.AWS_SESSION_TOKEN : env("AWS_SESSION_TOKEN");
		if (!skipAuth && !explicitProfile && !role && accessKeyId && secretAccessKey)
			config.credentials = { accessKeyId, secretAccessKey, ...(sessionToken ? { sessionToken } : {}) };
		const regional =
			!explicitEndpoint &&
			(env("NO_PROXY") || env("no_proxy")) &&
			(env("HTTPS_PROXY") ||
				env("https_proxy") ||
				env("HTTP_PROXY") ||
				env("http_proxy") ||
				env("ALL_PROXY") ||
				env("all_proxy"));
		const proxy = regional ? undefined : resolveHttpProxyUrlForTarget(model.baseUrl, options.env);
		let requestHandler = proxy ? proxyHandler(proxy) : undefined;
		if (requestHandler) config.requestHandler = requestHandler;
		else if (env("AWS_BEDROCK_FORCE_HTTP1") === "1") config.requestHandler = new NodeHttpHandler();
		if (regional) {
			prepare = async (client, signal) => {
				const target = await regionalEndpoint(client);
				signal.throwIfAborted();
				const url = resolveHttpProxyUrlForTarget(target, options.env);
				if (url) {
					requestHandler = proxyHandler(url);
					client.config.requestHandler = requestHandler;
				}
			};
		}
		if ((regional || proxy) && !role && !strictProfile) {
			config.credentialDefaultProvider = (init) =>
				defaultProvider({
					...init,
					get clientConfig() {
						return { ...init.clientConfig, ...(requestHandler && { requestHandler }) };
					},
				});
		}
		if (strictProfile && !skipAuth && !token) {
			const filepath = env("AWS_SHARED_CREDENTIALS_FILE"),
				configFilepath = env("AWS_CONFIG_FILE");
			config.credentials = fromIni({
				profile: strictProfile,
				...(filepath && { filepath }),
				...(configFilepath && { configFilepath }),
				get clientConfig() {
					return { region: config.region, ...(requestHandler && { requestHandler }) };
				},
			});
		} else if (role?.type === "container")
			config.credentials = fromHttp({
				awsContainerCredentialsRelativeUri: role.relativeUri,
				awsContainerCredentialsFullUri: role.fullUri,
				awsContainerAuthorizationToken: role.authorizationToken,
				awsContainerAuthorizationTokenFile: role.authorizationTokenFile,
			});
		else if (role?.type === "web-identity")
			config.credentials = fromTokenFile({
				webIdentityTokenFile: role.tokenFile,
				roleArn: role.roleArn,
				roleSessionName: role.sessionName || `tome-bedrock-${uuidv7()}`,
				get clientConfig() {
					return { region: config.region, ...(requestHandler && { requestHandler }) };
				},
			});
	} else {
		if (role) throw new Error("Scoped Bedrock role credentials require Node.js");
		config.region = configuredRegion || (explicitEndpoint ? fromEndpoint : undefined) || "us-east-1";
	}
	if (token !== undefined && !skipAuth) {
		config.token = { token };
		config.authSchemePreference = ["httpBearerAuth"];
	} else if (skipAuth || explicitProfile || scopedKeys || role) config.authSchemePreference = ["sigv4"];
	return { config, prepare };
}
function isHttpResponse(value: unknown): value is HttpResponse {
	return (
		value !== null &&
		typeof value === "object" &&
		"statusCode" in value &&
		typeof value.statusCode === "number" &&
		"headers" in value &&
		value.headers !== null &&
		typeof value.headers === "object"
	);
}
export function bedrockClient(model: Model<"bedrock-converse-stream">, options: BedrockOptions) {
	const { config, prepare } = configuration(model, options);
	const client = new BedrockRuntimeClient(config);
	let observerSignal = options.signal;
	let observation: "pending" | "complete" | undefined;
	if (options.onResponse) {
		const onResponse = options.onResponse;
		const middleware: DeserializeMiddleware<object, MetadataBearer> = (next) => async (args) => {
			const result = await next(args);
			if (isHttpResponse(result.response)) {
				observation = "pending";
				await observeResponse(
					{ status: result.response.statusCode, headers: { ...result.response.headers } },
					model,
					{ onResponse },
					observerSignal,
				);
				observation = "complete";
			}
			return result;
		};
		client.middlewareStack.add(middleware, {
			step: "deserialize",
			name: "tome-ai-response-headers",
			priority: "low",
		});
	}
	const headers = providerHeadersToRecord(model.headers, options.headers);
	if (headers) {
		const middleware: BuildMiddleware<object, MetadataBearer> = (next) => async (args) => {
			const target = isRecord(args.request) ? args.request.headers : undefined;
			if (isRecord(target)) {
				for (const [name, value] of Object.entries(headers))
					if (!/^(?:authorization|host)$|^x-amz-/i.test(name)) target[name] = value;
			}
			return next(args);
		};
		client.middlewareStack.add(middleware, { step: "build", name: "tome-ai-custom-headers", priority: "low" });
	}
	async function send(command: ConverseStreamCommand, signal: AbortSignal) {
		observerSignal = signal;
		try {
			return await raceWithAbortSignal(client.send(command, { abortSignal: signal }), signal);
		} catch (error) {
			// The command deadline can reject the send before the middleware reports its own timeout.
			if (signal.aborted && !options.signal?.aborted && observation === "pending")
				throw new ResponseObserverError(error);
			throw error;
		}
	}
	return { client, prepare, send, observedResponse: () => observation === "complete" };
}
