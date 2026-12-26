/** True only for the loopback names supported by the built-in MCP client. */
export function isMcpLoopback(url: URL) {
	return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

const credentialNames = new Set([
	"accesstoken",
	"refreshtoken",
	"idtoken",
	"token",
	"apikey",
	"clientsecret",
	"authorization",
]);

/** Return a displayable problem without echoing credential material from the URL. */
export function mcpEndpointProblem(url: URL, authenticated: boolean): string | undefined {
	if (url.protocol !== "https:" && url.protocol !== "http:") return "Choose an HTTP or HTTPS MCP address.";
	if (
		url.username ||
		url.password ||
		url.href.includes("#") ||
		[...url.searchParams.keys()].some((name) => credentialNames.has(name.replace(/[-_]/g, "").toLowerCase()))
	)
		return "Enter the MCP address without credentials or a fragment. Use the sign-in fields for access.";
	if (authenticated && url.protocol !== "https:" && !isMcpLoopback(url))
		return "Use HTTPS to sign in or send a token to a remote MCP server.";
	return;
}

/** Read an unambiguous code-only reply. The caller must still verify the state and issuer for this attempt. */
export function mcpSignInCode(query: URLSearchParams): string | undefined {
	const code = query.get("code");
	if (
		!code ||
		query.getAll("code").length !== 1 ||
		!query.get("state") ||
		query.getAll("state").length !== 1 ||
		query.getAll("iss").length > 1 ||
		query.get("iss") === "" ||
		query.has("error") ||
		query.has("access_token") ||
		query.has("refresh_token") ||
		query.has("id_token")
	)
		return;
	return code;
}
