import { indexWidget, widgetArtifact } from "./widgets.js";
import { randomUUID } from "node:crypto";
import { open, rm } from "node:fs/promises";
import { join } from "node:path";
import { inlineImage } from "@tome/shared";
import type { StoredAttachment, TomeDb } from "../../../src/storage/database.js";

type Destination = { origin: "upload" | "artifact"; channelId: string | null };
type FileInfo = { filename: string; mimeType: string };

export function sharedFile({ id, filename, mimeType, sizeBytes, modality, url }: StoredAttachment) {
	return { id, filename, mimeType, sizeBytes, modality, url };
}

export async function saveAttachment(db: TomeDb, { origin, channelId, ...file }: Destination & FileInfo, data: Buffer) {
	const [saved] = await saveAttachments(db, { origin, channelId }, [{ ...file, data }]);
	if (!saved) throw new Error("Missing saved attachment.");
	return saved;
}

export async function saveAttachments(db: TomeDb, destination: Destination, files: (FileInfo & { data: Buffer })[]) {
	const created: string[] = [];
	try {
		const rows: { row: Parameters<TomeDb["createAttachment"]>[0]; widget: ReturnType<typeof widgetArtifact> }[] = [];
		for (const { filename, mimeType, data } of files) {
			const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-200);
			const diskPath = join(db.attachmentsDir, `${randomUUID()}-${safeName}`);
			const file = await open(diskPath, "wx", 0o600);
			created.push(diskPath);
			try {
				await file.writeFile(data);
			} finally {
				await file.close();
			}
			rows.push({
				widget:
					destination.channelId && destination.origin === "artifact" ? widgetArtifact(filename, data) : undefined,
				row: {
					...destination,
					filename,
					mimeType,
					diskPath,
					sizeBytes: data.length,
					modality: inlineImage(mimeType) ? "image" : "document",
				},
			});
		}
		// Publish the whole set together, keeping file I/O outside the database lock.
		return await db.sqlite.transaction(async (tx) => {
			const saved = [];
			for (const { row, widget } of rows) {
				const file = await db.createAttachment(row, tx);
				if (widget && file.channelId) await indexWidget(tx, file.channelId, file.id, widget);
				saved.push(file);
			}
			return saved;
		});
	} catch (error) {
		for (const path of created)
			await rm(path, { force: true }).catch(() => process.emitWarning("Could not remove an incomplete attachment."));
		throw error;
	}
}
