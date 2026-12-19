import * as previous0 from "@tome/ai/api/cloudflare/client";
import * as current0 from "@tome/ai/api/cloudflare/endpoints";
import * as previous1 from "@tome/ai/api/google/shared";
import * as current1 from "@tome/ai/api/google/protocol";
import * as previous2 from "@tome/ai/api/mistral/conversations.lazy";
import * as current2 from "@tome/ai/api/mistral/chat-completions.lazy";
import * as previous3 from "@tome/ai/api/mistral/conversations";
import * as current3 from "@tome/ai/api/mistral/chat-completions";
import * as previous4 from "@tome/ai/api/openai/completions.lazy";
import * as current4 from "@tome/ai/api/openai/chat-completions.lazy";
import * as previous5 from "@tome/ai/api/openai/completions";
import * as current5 from "@tome/ai/api/openai/chat-completions";
import * as previous6 from "@tome/ai/api/openai/responses-shared";
import * as current6 from "@tome/ai/api/openai/responses-codec";
import * as previous7 from "@tome/ai/api/shared/classifier-shared";
import * as current7 from "@tome/ai/api/shared/classifier-http";
import * as previous8 from "@tome/ai/api/shared/system-one-shared";
import * as current8 from "@tome/ai/api/shared/system-one-protocol";
import * as previous9 from "@tome/ai/providers/cloudflare-stream";
import * as current9 from "@tome/ai/providers/cloudflare-endpoints";
import * as previous10 from "@tome/ai/providers/openrouter-api";
import * as current10 from "@tome/ai/providers/openrouter-catalog";
import * as previous11 from "@tome/ai/utils/estimate";
import * as current11 from "@tome/ai/utils/token-estimates";
import * as previous12 from "@tome/ai/utils/identity";
import * as current12 from "@tome/ai/utils/client-identity";
import * as previous13 from "@tome/ai/utils/validation";
import * as current13 from "@tome/ai/utils/tool-validation";

const contract0: typeof current0 = previous0;
const previousContract0: typeof previous0 = current0;
const contract1: typeof current1 = previous1;
const previousContract1: typeof previous1 = current1;
const contract2: typeof current2 = previous2;
const previousContract2: typeof previous2 = current2;
const contract3: typeof current3 = previous3;
const previousContract3: typeof previous3 = current3;
const contract4: typeof current4 = previous4;
const previousContract4: typeof previous4 = current4;
const contract5: typeof current5 = previous5;
const previousContract5: typeof previous5 = current5;
const contract6: typeof current6 = previous6;
const previousContract6: typeof previous6 = current6;
const contract7: typeof current7 = previous7;
const previousContract7: typeof previous7 = current7;
const contract8: typeof current8 = previous8;
const previousContract8: typeof previous8 = current8;
const contract9: typeof current9 = previous9;
const previousContract9: typeof previous9 = current9;
const contract10: typeof current10 = previous10;
const previousContract10: typeof previous10 = current10;
const contract11: typeof current11 = previous11;
const previousContract11: typeof previous11 = current11;
const contract12: typeof current12 = previous12;
const previousContract12: typeof previous12 = current12;
const contract13: typeof current13 = previous13;
const previousContract13: typeof previous13 = current13;

void [
	contract0,
	previousContract0,
	contract1,
	previousContract1,
	contract2,
	previousContract2,
	contract3,
	previousContract3,
	contract4,
	previousContract4,
	contract5,
	previousContract5,
	contract6,
	previousContract6,
	contract7,
	previousContract7,
	contract8,
	previousContract8,
	contract9,
	previousContract9,
	contract10,
	previousContract10,
	contract11,
	previousContract11,
	contract12,
	previousContract12,
	contract13,
	previousContract13,
];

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
