import { Type } from "typebox";
import { Value } from "typebox/value";

const claims = Type.Object({
	"https://api.openai.com/auth": Type.Object({ chatgpt_account_id: Type.Unknown() }),
});

export function codexAccount(token: string): unknown {
	const parts = token.split(".");
	const invalid = "Failed to extract accountId from token";
	if (parts.length !== 3 || !parts[1]) throw new Error(invalid);
	const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
	let value: unknown;
	try {
		const bytes = Uint8Array.from(atob(b64), (char) => char.charCodeAt(0));
		value = JSON.parse(new TextDecoder().decode(bytes));
	} catch {
		throw new Error(invalid);
	}
	if (!Value.Check(claims, value)) throw new Error(invalid);
	const account = value["https://api.openai.com/auth"].chatgpt_account_id;
	if (!account) throw new Error(invalid);
	return account;
}
