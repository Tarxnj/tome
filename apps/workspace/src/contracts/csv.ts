export function csvCell(value: string | boolean | number | null | undefined): string {
	if (typeof value === "number") return String(value);
	let text = String(value ?? "");
	if (/^[\s]*[=+\-@]|^[\t\r\n]/.test(text)) {
		text = `'${text}`;
	}
	return `"${text.replace(/"/g, '""')}"`;
}
