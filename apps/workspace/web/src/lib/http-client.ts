import { createClient } from "@tome/kit/client";
import { clearSessionToken, ensureSessionToken } from "./session-token.js";

export { successResponse } from "@tome/kit/protocol";

export const { requestJson, requestData } = createClient({
	async authorize(headers) {
		const token = await ensureSessionToken();
		if (token) headers.set("x-tome-token", token);
	},
	unauthorized: clearSessionToken,
});
