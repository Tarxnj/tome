import { createHash } from "node:crypto";

/** Keep the revision tied to the worker, icon and exact set of public build files. */
export function buildPhoneWorker(source: string, integrity: Record<string, string>, icon: string) {
	let code = source;
	function assign(name: string, before: string, after: string) {
		const marker = `const ${name} = ${before};`;
		if (!code.includes(marker)) throw new Error(`Missing phone worker setting: ${name}`);
		code = code.replace(marker, () => `const ${name} = ${after};`);
	}
	assign("shellIntegrity", "{}", JSON.stringify(integrity));
	assign("notificationIcon", '"/tome-icon.png"', JSON.stringify(icon));
	const revision = createHash("sha256").update(code).digest("hex").slice(0, 20);
	assign("shellRevision", '"development"', JSON.stringify(revision));
	return code;
}
