// The formatted renderer and its plain text fallback must recognize the same panels.
export const answerFence = /^ {0,3}(```|~~~)[ \t]*tome-ui[ \t]*\r?$/m;

export function plainReply(content: string) {
	if (!answerFence.test(content)) return content;
	const lines: string[] = [];
	let fence: string | undefined;
	for (const line of content.split("\n")) {
		if (fence) {
			if (line.trim() === fence) fence = undefined;
			continue;
		}
		fence = answerFence.exec(line)?.[1];
		lines.push(fence ? "[Interactive answer]" : line);
	}
	return lines.join("\n");
}
