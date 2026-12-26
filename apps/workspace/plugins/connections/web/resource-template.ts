import { parseTemplate } from "url-template";
import { APP_CONTEXT_ADDRESS_LIMIT } from "@tome/shared";

export function resourceTemplate(pattern: string) {
	if (!pattern || pattern.length > APP_CONTEXT_ADDRESS_LIMIT) return;
	const names = new Map<string, boolean>();
	const uses: string[] = [];
	for (const part of pattern.split("{").slice(1)) {
		const close = part.indexOf("}");
		if (close <= 0 || part.includes("}", close + 1)) return;
		const expression = part.slice(0, close);
		const optional = /^[?&#;]/.test(expression);
		const parameters = expression.replace(/^[?&#;+./]/, "").split(",");
		for (const parameter of parameters) {
			const name = parameter.replace(/(?:\*|:[1-9]\d{0,3})$/, "");
			if (!/^(?:[\w.-]|%[0-9a-f]{2})+$/i.test(name)) return;
			uses.push(name);
			names.set(name, !optional || names.get(name) === true);
		}
	}
	if (pattern.split("{", 1)[0]?.includes("}")) return;
	return {
		fields: Array.from(names, ([name, required]) => ({ name, required, description: undefined })),
		address(values: Record<string, string>) {
			const inputs = { ...values };
			Object.setPrototypeOf(inputs, null);
			let length = 0;
			for (const name of uses) {
				length += inputs[name]?.length ?? 0;
				if (length > APP_CONTEXT_ADDRESS_LIMIT) return;
			}
			const uri = parseTemplate(pattern).expand(inputs);
			return uri && uri.length <= APP_CONTEXT_ADDRESS_LIMIT ? uri : undefined;
		},
	};
}
