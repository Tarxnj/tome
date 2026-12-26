import { expect, test } from "vitest";
import { generateImages } from "../src/images.ts";
import { fauxAssistantMessage } from "../src/providers/faux.ts";
import type { ImageModel } from "../src/types.ts";
import { flagOpenRouterEmptyStop } from "../src/utils/openrouter-finish-reason.ts";
import { isRetryableAssistantError } from "../src/utils/retry.ts";

test.each(["openrouter-images", "openrouter-chat-images"] as const)(
	"%s removes lone surrogates and preserves valid pairs in outgoing text",
	async (api) => {
		const model: ImageModel<typeof api> = {
			type: "image",
			api,
			id: "fixture",
			name: "Fixture",
			provider: "openrouter",
			baseUrl: "https://offline.invalid/v1",
			input: ["text"],
			output: ["image"],
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		};
		let text: unknown;
		const result = await generateImages(
			model,
			{ input: [{ type: "text", text: "a\uD800b🙂\uDC00c" }] },
			{
				apiKey: "offline",
				fetch: async (_url, init) => {
					const body = JSON.parse(String(init?.body));
					text = api === "openrouter-images" ? body.prompt : body.messages[0].content[0].text;
					return Response.json({
						data: [{ b64_json: "AA==", media_type: "image/png" }],
						choices: [{ message: { content: "Done" } }],
					});
				},
			},
		);
		expect(result.stopReason).toBe("stop");
		expect(text).toBe("ab🙂c");
	},
);

test.each(["MALFORMED_RESPONSE", "malformed_response", "error", "stop"])(
	"an empty native stop %s follows the documented sentinel rule",
	(reason) => {
		const message = fauxAssistantMessage([{ type: "thinking", thinking: "Only reasoning" }]);
		flagOpenRouterEmptyStop(message, reason);
		const failed = reason.toLowerCase() === "malformed_response";
		expect(message.stopReason).toBe(failed ? "error" : "stop");
		expect(isRetryableAssistantError(message)).toBe(failed);
	},
);
