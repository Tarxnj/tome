import { createHostFixture } from "@tome/kit/testing";
import { createTomeServer, type CreateServerOptions } from "../http/http-server.js";

type TestOptions = Pick<
	CreateServerOptions,
	| "policyFile"
	| "shortcutsFile"
	| "appExtensions"
	| "backgroundHost"
	| "disabledApps"
	| "disabledExtensions"
	| "extensions"
	| "extensionFiles"
	| "offeredExtensions"
	| "watchExtensions"
	| "uiExtensions"
	| "webDistDir"
	| "sessionWorkers"
>;

/** Start a loopback host in a temporary directory. Close the fixture after each test to release its data and sockets. */
export async function createTestHost(options: TestOptions = {}) {
	const { host, request, local, dispose } = await createHostFixture(
		(address) => createTomeServer({ webDistDir: null, ...options, ...address }),
		(server, headers) => headers.set("x-tome-token", server.token),
	);
	return {
		host,
		request,
		dispose,
		async open(page: { goto(url: string): Promise<unknown> }, path = "/") {
			if (!options.webDistDir) throw new Error("Pass the built webDistDir to open the browser fixture.");
			await page.goto(local(path));
		},
	};
}
