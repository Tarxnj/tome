import { type AssistantMessageEventStream, fauxProvider, normalizeContext } from "@tome/ai";
import * as cloudflareClient from "@tome/ai/api/cloudflare/client";
import * as cloudflareEndpoints from "@tome/ai/api/cloudflare/endpoints";
import * as googleShared from "@tome/ai/api/google/shared";
import * as googleProtocol from "@tome/ai/api/google/protocol";
import * as lazyConversations from "@tome/ai/api/mistral/conversations.lazy";
import * as lazyMistral from "@tome/ai/api/mistral/chat-completions.lazy";
import * as mistralConversations from "@tome/ai/api/mistral/conversations";
import * as mistralChat from "@tome/ai/api/mistral/chat-completions";
import * as lazyCompletions from "@tome/ai/api/openai/completions.lazy";
import * as lazyOpenAI from "@tome/ai/api/openai/chat-completions.lazy";
import * as openAICompletions from "@tome/ai/api/openai/completions";
import * as openAIChat from "@tome/ai/api/openai/chat-completions";
import * as responsesShared from "@tome/ai/api/openai/responses-shared";
import * as responsesCodec from "@tome/ai/api/openai/responses-codec";
import * as classifierShared from "@tome/ai/api/shared/classifier-shared";
import * as classifierHttp from "@tome/ai/api/shared/classifier-http";
import * as systemOneShared from "@tome/ai/api/shared/system-one-shared";
import * as systemOneProtocol from "@tome/ai/api/shared/system-one-protocol";
import * as cloudflareStream from "@tome/ai/providers/cloudflare-stream";
import * as cloudflareProvider from "@tome/ai/providers/cloudflare-endpoints";
import * as openRouterApi from "@tome/ai/providers/openrouter-api";
import * as openRouterCatalog from "@tome/ai/providers/openrouter-catalog";
import * as estimate from "@tome/ai/utils/estimate";
import * as tokenEstimates from "@tome/ai/utils/token-estimates";
import * as identity from "@tome/ai/utils/identity";
import * as clientIdentity from "@tome/ai/utils/client-identity";
import * as validation from "@tome/ai/utils/validation";
import * as toolValidation from "@tome/ai/utils/tool-validation";

const model = fauxProvider().getModel();
const context = normalizeContext({ messages: [] });
for (const createApi of [lazyOpenAI.openAICompletionsApi, lazyMistral.mistralConversationsApi]) {
	const stream: AssistantMessageEventStream = createApi().stream(model, context, { signal: AbortSignal.abort() });
	void stream;
}

void (cloudflareClient satisfies typeof cloudflareEndpoints);
void (cloudflareEndpoints satisfies typeof cloudflareClient);
void (googleShared satisfies typeof googleProtocol);
void (googleProtocol satisfies typeof googleShared);
void (lazyConversations satisfies typeof lazyMistral);
void (lazyMistral satisfies typeof lazyConversations);
void (mistralConversations satisfies typeof mistralChat);
void (mistralChat satisfies typeof mistralConversations);
void (lazyCompletions satisfies typeof lazyOpenAI);
void (lazyOpenAI satisfies typeof lazyCompletions);
void (openAICompletions satisfies typeof openAIChat);
void (openAIChat satisfies typeof openAICompletions);
void (responsesShared satisfies typeof responsesCodec);
void (responsesCodec satisfies typeof responsesShared);
void (classifierShared satisfies typeof classifierHttp);
void (classifierHttp satisfies typeof classifierShared);
void (systemOneShared satisfies typeof systemOneProtocol);
void (systemOneProtocol satisfies typeof systemOneShared);
void (cloudflareStream satisfies typeof cloudflareProvider);
void (cloudflareProvider satisfies typeof cloudflareStream);
void (openRouterApi satisfies typeof openRouterCatalog);
void (openRouterCatalog satisfies typeof openRouterApi);
void (estimate satisfies typeof tokenEstimates);
void (tokenEstimates satisfies typeof estimate);
void (identity satisfies typeof clientIdentity);
void (clientIdentity satisfies typeof identity);
void (validation satisfies typeof toolValidation);
void (toolValidation satisfies typeof validation);

// @ts-expect-error Internal request modules stay private after renaming.
export type PrivateCompletionsCompat = typeof import("@tome/ai/api/openai/completions-compat");

// @ts-expect-error Internal request modules stay private after renaming.
export type PrivateCompletionsMessages = typeof import("@tome/ai/api/openai/completions-messages");

// @ts-expect-error Internal request modules stay private after renaming.
export type PrivateCompletionsRequest = typeof import("@tome/ai/api/openai/completions-request");

// @ts-expect-error Internal request modules stay private after renaming.
export type PrivateChatCompletionsCompat = typeof import("@tome/ai/api/openai/chat-completions-compat");

// @ts-expect-error Internal request modules stay private after renaming.
export type PrivateChatCompletionsMessages = typeof import("@tome/ai/api/openai/chat-completions-messages");

// @ts-expect-error Internal request modules stay private after renaming.
export type PrivateChatCompletionsRequest = typeof import("@tome/ai/api/openai/chat-completions-request");
