const numbers = new Map<string, Intl.NumberFormat>();
export function display(locale: string, value: number, format = "number", axis = false) {
	if (!Number.isFinite(value)) return "—";
	const size = Math.abs(value);
	const notation =
		size >= 1e12 || (size > 0 && size < 1e-7) ? "scientific" : axis && size >= 1000 ? "compact" : "standard";
	const digits = format === "input" ? 15 : notation !== "standard" || (size > 0 && size < 0.01) ? 5 : 0;
	const key = `${locale}/${format}/${notation}/${digits}`;
	let formatter = numbers.get(key);
	if (!formatter) {
		const style: Intl.NumberFormatOptions =
			format === "number" || format === "input"
				? { maximumFractionDigits: 4 }
				: format === "percent"
					? { style: "percent", maximumFractionDigits: 1 }
					: { style: "currency", currency: format };
		formatter = new Intl.NumberFormat(locale, {
			...style,
			notation,
			...(digits && { maximumSignificantDigits: digits }),
		});
		if (numbers.size >= 32) numbers.clear();
		numbers.set(key, formatter);
	}
	return formatter.format(size === 0 ? 0 : value);
}
