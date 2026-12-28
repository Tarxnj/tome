import { PassThrough } from "node:stream";
export function terminal() {
	const input = Object.assign(new PassThrough(), {
		isTTY: true,
		isRaw: false,
		setRawMode(value: boolean) {
			this.isRaw = value;
		},
	});
	const output = Object.assign(new PassThrough(), { isTTY: true, rows: 9, columns: 40 });
	let frames = "";
	output.on("data", (chunk) => {
		frames += chunk.toString();
	});
	return { input, output, frames: () => frames };
}
