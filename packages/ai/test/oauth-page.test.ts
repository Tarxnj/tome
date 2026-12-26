import { expect, test } from "vitest";
import { oauthErrorHtml, oauthPendingHtml, oauthSuccessHtml } from "../src/utils/oauth-page.ts";

test("sign-in results show the tome mark and keep untrusted text inert without loading remote assets", () => {
	const message = '<script>alert("test")</script>';
	for (const html of [
		oauthSuccessHtml(message),
		oauthPendingHtml(message),
		oauthErrorHtml(message, "<img onerror=alert(1)>"),
	]) {
		expect(html).toContain(">tome</");
		expect(html).toContain("&lt;script&gt;");
		expect(html).not.toMatch(/<script|<img|https?:|@import/);
	}
	expect(oauthSuccessHtml("Account connected.")).toContain("Sign-in complete");
	expect(oauthPendingHtml(message)).toContain("One more step");
	expect(oauthErrorHtml("Declined")).not.toContain("Sign-in complete");
});
