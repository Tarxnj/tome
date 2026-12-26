import assert from "node:assert/strict";

// Measure the letters, since an aligned wrapper can still indent the text with padding or a leading icon.
export async function assertThreadAlignment(page, ...labels) {
	const { x, width } = await page.locator("[data-transcript-column]").boundingBox();
	const input = await page.locator('[data-slot="message-input"]').boundingBox();
	assert.ok(Math.abs(input.x - x) <= 1 && Math.abs(input.width - width) <= 1, "Prompt and history share a column");
	for (const label of labels) {
		const start = await label.evaluate((node) => {
			const text = document.createRange();
			text.selectNodeContents(node);
			return text.getBoundingClientRect().left;
		});
		assert.ok(Math.abs(start - x) <= 1, `${label} starts at ${start} instead of ${x}`);
	}
}
