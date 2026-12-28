import { fileURLToPath } from "node:url";

export function workspaceModules(page) {
	const input = page.getByLabel("Workspace module file");
	const button = (name) => page.getByRole("button", { name, exact: true });
	const accept = button("Trust and install");
	const additional = page.getByRole("checkbox", { name: "Add controls only" });
	const upload = (name, source) =>
		input.setInputFiles({ name: `${name}.mjs`, mimeType: "text/javascript", buffer: Buffer.from(source) });
	async function confirm(projectId) {
		if (projectId) await page.getByLabel("Apply workspace to").selectOption(projectId);
		await accept.click();
		await accept.waitFor({ state: "hidden" });
	}
	return {
		upload,
		additional,
		accept,
		enable: (name) => page.getByRole("checkbox", { name: `Enable ${name}.mjs` }),
		cancel: button("Cancel installation"),
		async install(name, source, projectId) {
			await upload(name, source);
			await additional.check();
			await confirm(projectId);
		},
		async example(file, { projectId, controls = false } = {}) {
			await input.setInputFiles(fileURLToPath(new URL(`../../examples/${file}`, import.meta.url)));
			if (controls) await additional.check();
			await confirm(projectId);
		},
	};
}
