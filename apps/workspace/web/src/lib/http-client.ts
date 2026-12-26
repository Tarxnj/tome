import { createClient } from "@tome/spine/client";
import { clearSessionToken, ensureSessionToken } from "./session-token.js";

export { successResponse } from "@tome/spine/protocol";

export const { requestJson, requestData } = createClient({
	async authorize(headers) {
		const token = await ensureSessionToken();
		if (token) headers.set("x-tome-token", token);
	},
	unauthorized: clearSessionToken,
});
