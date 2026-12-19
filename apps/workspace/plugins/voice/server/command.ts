export function voiceCommand(command: string, args: string[]): [string, string[]] {
	return command.endsWith(".cjs") ? [process.execPath, [command, ...args]] : [command, args];
}
