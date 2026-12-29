import { maxWidgetExportChars } from "@tome/shared";

export type WidgetDownload = {
	name: string;
	blob: Blob;
	json?: string;
};

const fileTypes = new Set([
	"bin",
	"txt",
	"csv",
	"tsv",
	"md",
	"pdf",
	"png",
	"jpg",
	"jpeg",
	"webp",
	"gif",
	"docx",
	"xlsx",
	"pptx",
	"ods",
	"odt",
	"zip",
	"wav",
	"mp3",
	"mp4",
	"webm",
]);

/** Use the filename shown on the owner's review surface. Never trust the widget's MIME type or a File's own name. */
export function widgetDownload(packet: Record<string, unknown>): WidgetDownload | undefined {
	const { name, json, blob } = packet;
	if (typeof name !== "string" || name.length > 69) return;
	const parts = /^([a-zA-Z0-9][a-zA-Z0-9 _-]{0,63})\.([a-z0-9]{2,4})$/.exec(name);
	if (!parts?.[1] || !parts[2] || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(parts[1].trimEnd())) return;
	if (blob instanceof Blob && json === undefined && fileTypes.has(parts[2]))
		return { name, blob: blob.slice(0, blob.size, "application/octet-stream") };

	if (
		parts[2] !== "json" ||
		blob !== undefined ||
		typeof json !== "string" ||
		json.length > maxWidgetExportChars ||
		/[\ud800-\udfff\u202a-\u202e\u2066-\u2069]/u.test(json)
	)
		return;
	try {
		JSON.parse(json);
		return { name, blob: new Blob([json], { type: "application/json" }), json };
	} catch {
		return;
	}
}
