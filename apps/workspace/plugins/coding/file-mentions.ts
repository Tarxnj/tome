export const maxFileMentions = 4;
export const mentionByteLimit = 128 * 1024;

export function mentionPath(path: string, directory = false) {
	return (
		path.length <= 256 &&
		/^[\p{L}\p{M}\p{N} _+./()-]+$/u.test(path) &&
		path.split("/").every((part) => part && !part.startsWith(".") && part.trim() === part) &&
		(directory || /\.[\w-]+$/.test(path))
	);
}

export function* fileMentions(text: string) {
	for (const { name, from, to } of fileMentionRanges(text)) yield { name, from, to };
}

/** Include the original selection and UTF-16 offset, skipping blockquotes without shifting later ranges. */
export function* fileMentionRanges(text: string) {
	const authored = text.replace(/^[ \t]*>.*$/gm, (line) => " ".repeat(line.length));
	const files =
		/(?:^|\s)@(?:"([^"\r\n]{1,256})"|([\w-][\w./-]{0,240}\.[\w-]+))(?:#L(\d+)(?:-L?(\d+))?)?(?=\s|$|[,;?!]|\.(?:\s|$))/g;
	for (const match of authored.matchAll(files)) {
		const name = match[1] ?? match[2];
		if (!name || !mentionPath(name)) continue;
		const from = Number(match[3] ?? 1),
			to = Number(match[4] ?? match[3] ?? Infinity);
		if (!Number.isSafeInteger(from) || from < 1 || from > to || (to !== Infinity && !Number.isSafeInteger(to)))
			continue;
		const label = match[0].trimStart();
		yield { name, from, to, start: match.index + match[0].length - label.length, text: label };
	}
}
