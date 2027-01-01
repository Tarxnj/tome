export function npmRegistry(value = "https://registry.npmjs.org/") {
	const url = registryUrl(value);
	if (!url.pathname.endsWith("/")) url.pathname += "/";
	return url.href;
}

export function registryUrl(value: string) {
	const url = new URL(value);
	const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
	if (
		(url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) ||
		url.username ||
		url.password ||
		url.search ||
		url.hash
	)
		throw new Error("Use an HTTPS registry or a loopback HTTP fixture without credentials.");
	// URL retains an empty ? or # in href. Remove it before appending registry paths.
	url.search = "";
	url.hash = "";
	return url;
}
