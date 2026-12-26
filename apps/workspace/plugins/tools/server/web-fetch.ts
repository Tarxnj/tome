import { cancelStream } from "@tome/ai/utils/abort";
import { defineTool } from "@tome/agent";
import { Type } from "typebox";
import { assertPublicHttpUrl, readBoundedResponseText } from "../../../src/security.js";

const MAX_WEB_FETCH_BYTES = 512 * 1024;

function stripHtml(html: string): string {
	return html
		.replace(/<script[\s\S]*?<\/script>/gi, " ")
		.replace(/<style[\s\S]*?<\/style>/gi, " ")
		.replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
		.replace(/<br\b[^>]*>|<\/(p|div|li|h[1-6]|tr|section|article)>/gi, "\n")
		.replace(/<[^>]+>/g, " ")
		.replace(/&nbsp;/gi, " ")
		.replace(/&amp;/gi, "&")
		.replace(/&lt;/gi, "<")
		.replace(/&gt;/gi, ">")
		.replace(/&quot;/gi, '"')
		.replace(/&#39;/gi, "'")
		.replace(/[ \t]+\n/g, "\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}

export const webFetchTool = defineTool({
	name: "web_fetch",
	description: "Fetch a public HTTP/HTTPS web page and return its readable text content.",
	parameters: Type.Object({
		url: Type.String({ description: "Public http:// or https:// URL to fetch" }),
	}),
	execute: async (args, api) => {
		let url = await assertPublicHttpUrl(args.url, { bypassCache: true });
		const options = {
			headers: { "user-agent": "tome-Agent/1.0 (+local)" },
			signal: AbortSignal.any([api.signal, AbortSignal.timeout(15_000)]),
		};
		let res = await fetch(url.href, { ...options, redirect: "manual" });
		if ([301, 302, 303, 307, 308].includes(res.status)) {
			cancelStream(res.body);
			const loc = res.headers.get("location");
			if (!loc) throw new Error(`Redirect (${res.status}) with no Location header.`);
			url = await assertPublicHttpUrl(new URL(loc, url).href, { bypassCache: true });
			res = await fetch(url.href, { ...options, redirect: "error" });
		}
		const body = await readBoundedResponseText(res, MAX_WEB_FETCH_BYTES);
		const text = res.headers.get("content-type")?.toLowerCase().includes("html") ? stripHtml(body) : body;
		return {
			output: [{ type: "text", text: text.slice(0, 18_000) || "(empty response)" }],
			isError: !res.ok,
			details: { url: url.href, status: res.status },
		};
	},
});
