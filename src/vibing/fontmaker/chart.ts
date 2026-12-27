import {withGlyphImage} from "./artwork.js";
import {tokenFor, type Glyph} from "./project.js";

const columns = 20;
const rows = 10;
const cellWidth = 104;
const cellHeight = 90;

export async function buildChart(glyphs: readonly Glyph[]): Promise<Blob> {
	const canvas = document.createElement("canvas");
	canvas.width = columns * cellWidth + 1;
	canvas.height = rows * cellHeight + 1;
	const ctx = canvas.getContext("2d")!;
	const bySlot = new Map(glyphs.map(glyph => [glyph.slot, glyph]));

	ctx.fillStyle = "#fff";
	ctx.fillRect(0, 0, canvas.width, canvas.height);
	ctx.font = "15px ui-monospace, monospace";
	ctx.textAlign = "center";
	ctx.textBaseline = "middle";

	for (let slot = 0; slot < columns * rows; slot++) {
		const col = slot % columns;
		const row = Math.floor(slot / columns);
		const x = col * cellWidth;
		const y = row * cellHeight;
		const glyph = bySlot.get(slot);
		if (glyph) {
			ctx.fillStyle = "#faf7ff";
			ctx.fillRect(x, y, cellWidth, cellHeight);
			await withGlyphImage(glyph, image => {
				const scale = Math.min((cellWidth - 14) / image.naturalWidth, 53 / image.naturalHeight);
				const width = image.naturalWidth * scale;
				const height = image.naturalHeight * scale;
				ctx.drawImage(image, x + (cellWidth - width) / 2, y + 32 - height / 2, width, height);
			});
		}
		ctx.fillStyle = glyph ? "#48248e" : "#716682";
		ctx.fillText(tokenFor(slot), x + cellWidth / 2, y + 74);
	}

	ctx.strokeStyle = "#d8cde5";
	ctx.beginPath();
	for (let col = 0; col <= columns; col++) {
		const x = col * cellWidth + 0.5;
		ctx.moveTo(x, 0);
		ctx.lineTo(x, canvas.height);
	}
	for (let row = 0; row <= rows; row++) {
		const y = row * cellHeight + 0.5;
		ctx.moveTo(0, y);
		ctx.lineTo(canvas.width, y);
	}
	ctx.stroke();
	return new Promise((resolve, reject) => canvas.toBlob(blob => {
		if (blob) resolve(blob);
		else reject(new Error("Could not create the chart image."));
	}, "image/png"));
}
