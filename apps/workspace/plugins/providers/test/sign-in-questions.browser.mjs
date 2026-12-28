import assert from "node:assert/strict";
import { fauxProvider } from "@tome/ai";
import { visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkSignInQuestions(page, server) {
	const provider = "github-copilot";
	const previous = server.auth.models.getProvider(provider);
	const answers = [];
	let updateLink;
	const fixture = fauxProvider({ provider, models: [{ id: "fixture", name: "Question fixture" }] }).provider;
	server.auth.models.setProvider({
		...fixture,
		auth: {
			oauth: {
				name: "Question fixture",
				async login({ prompt, notify }) {
					answers.push(await prompt({ type: "text", message: "Organization, if any", optional: true }));
					updateLink = () => notify({ type: "auth_url", url: `${server.url}/fixture` });
					answers.push(await prompt({ type: "text", message: "Account name" }));
					answers.push(await prompt({ type: "text", message: "Organization name" }));
					answers.push(await prompt({ type: "secret", message: "Account secret" }));
					answers.push(await prompt({ type: "manual_code", message: "Return code" }));
					return { type: "oauth", access: "fixture", refresh: "fixture", expires: Date.now() + 3600000 };
				},
				refresh: async (credential) => credential,
				toAuth: async (credential) => ({ apiKey: credential.access }),
			},
		},
	});
	const dialog = page.getByRole("dialog");
	const continueButton = () => dialog.getByRole("button", { name: "Continue", exact: true });
	const submitted = "**/api/ai/oauth/*/submit";
	try {
		await visitPage(page, `${server.url}/settings/providers`);
		await page.getByText("Sign in with GitHub", { exact: true }).click();
		const optional = dialog.getByLabel("Organization, if any");
		await optional.waitFor();
		assert.equal(await optional.inputValue(), "");
		assert.ok(await continueButton().isEnabled(), "Optional text can be submitted blank");
		await continueButton().click();
		const account = dialog.getByLabel("Account name");
		await account.waitFor();
		assert.ok(await continueButton().isDisabled(), "Text is required unless the provider marks it optional");
		assert.equal(await account.getAttribute("placeholder"), "");
		assert.equal(await account.getAttribute("autocomplete"), "off");
		await account.fill("local-account");
		updateLink();
		await dialog.getByRole("link", { name: /Open GitHub Copilot sign-in/ }).waitFor();
		assert.equal(await account.inputValue(), "local-account", "A link update keeps the current answer");

		const held = Promise.withResolvers();
		await page.route(submitted, (route) => held.resolve(route), { times: 1 });
		await continueButton().click();
		const route = await held.promise;
		const oldAnswer = route.request().postDataJSON();
		const response = await route.fetch();
		assert.equal(response.status(), 200);
		const organization = dialog.getByLabel("Organization name");
		await organization.waitFor();
		assert.equal(await organization.inputValue(), "", "A new text question drops the earlier answer");
		await organization.fill("local-team");
		const replay = await page.request.post(route.request().url(), { data: oldAnswer });
		assert.equal(replay.status(), 409, "An earlier answer cannot consume the current question");
		await route.fulfill({ status: 409, json: { error: "The earlier question changed" } });
		await continueButton().waitFor();
		assert.equal(await organization.inputValue(), "local-team", "A late reply keeps the next answer");
		assert.equal(await dialog.getByRole("alert").count(), 0, "An earlier question's error stays with that question");
		await continueButton().click();
		const secret = dialog.getByLabel("Account secret");
		await secret.waitFor();
		assert.equal(await secret.getAttribute("type"), "password");
		assert.ok(await continueButton().isDisabled(), "A secret remains required");
		await secret.fill("fixture-secret");
		await continueButton().click();
		const code = dialog.getByLabel("Return code");
		await code.waitFor();
		assert.equal(await code.getAttribute("autocomplete"), "one-time-code");
		assert.equal(await code.getAttribute("placeholder"), "Paste code or full URL…");
		assert.ok(await continueButton().isDisabled(), "A manual code remains required");
		await code.fill("fixture-code");
		await code.press("Enter");
		await dialog.getByText(/Signed in to GitHub Copilot/).waitFor();
		await dialog.getByRole("button", { name: "Done", exact: true }).click();
		assert.deepEqual(answers, ["", "local-account", "local-team", "fixture-secret", "fixture-code"]);
		await server.auth.removeConnection(provider);
	} finally {
		server.auth.cancelOAuthForProvider(provider);
		if (previous) server.auth.models.setProvider(previous);
		await page.unroute(submitted);
	}
}
