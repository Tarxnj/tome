export function toCodemodeIdentifier(name: string): string {
	let result = "";
	for (const character of name)
		result += (result.length === 0 ? /^[A-Za-z_$]$/ : /^[A-Za-z0-9_$]$/).test(character) ? character : "_";
	return result || "_";
}

export function validateCodemodeToolNames(tools: readonly { readonly name: string; readonly jsName?: string }[]): void {
	const owned = new Map<string, string>();
	for (const tool of tools) {
		const jsName = tool.jsName ?? toCodemodeIdentifier(tool.name);
		const prevRaw = owned.get(tool.name);
		if (prevRaw !== undefined) {
			throw new Error(
				prevRaw === tool.name
					? `Tool names must be unique: "${tool.name}" is already registered`
					: `Tool script names must be unique: "${tool.name}" collides with script name of tool "${prevRaw}"`,
			);
		}
		owned.set(tool.name, tool.name);
		if (jsName !== tool.name) {
			const prevAlias = owned.get(jsName);
			if (prevAlias !== undefined) {
				throw new Error(
					`Tool script names must be unique: "${tool.name}" ("${jsName}") collides with tool "${prevAlias}"`,
				);
			}
			owned.set(jsName, tool.name);
		}
	}
}
