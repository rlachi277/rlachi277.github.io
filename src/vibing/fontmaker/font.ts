export const unitsPerEm = 1000;
export const ascent = 890;
const descent = unitsPerEm - ascent;
export const bitmapSize = 128;

export type Vertex = {x: number; y: number};
export type FontGlyph = {codePoint: number; advance: number; contours: Vertex[][]; bitmap?: {width: number; png: Uint8Array}};

// OpenType fields are big-endian. Signed fields use the same two's-complement bytes.
class Writer {
	private bytes: number[] = [];

	u8(...values: number[]): this {
		for (const value of values) this.bytes.push(value & 0xff);
		return this;
	}

	u16(...values: number[]): this {
		for (const value of values) this.u8(value >>> 8, value);
		return this;
	}

	u32(...values: number[]): this {
		for (const value of values) this.u16(value >>> 16, value);
		return this;
	}

	tag(value: string): this {
		for (let index = 0; index < value.length; index++) this.u8(value.charCodeAt(index));
		return this;
	}

	result(): Uint8Array<ArrayBuffer> {
		return Uint8Array.from(this.bytes);
	}
}

function join(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
	const output = new Uint8Array(parts.reduce((count, part) => count + part.length, 0));
	let offset = 0;
	for (const part of parts) {
		output.set(part, offset);
		offset += part.length;
	}
	return output;
}

function paddedLength(length: number): number {
	return Math.ceil(length / 4) * 4;
}

function searchParams(count: number, size: number): [number, number, number] {
	const selector = Math.floor(Math.log2(count));
	const range = 2 ** selector * size;
	return [range, selector, count * size - range];
}

function checksum(bytes: Uint8Array): number {
	let sum = 0;
	for (let offset = 0; offset < bytes.length; offset += 4) {
		const word = (bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3];
		sum = (sum + word) >>> 0;
	}
	return sum;
}

function packTables(tables: Record<string, Uint8Array>): Uint8Array<ArrayBuffer> {
	const tags = Object.keys(tables).sort();
	const directory = new Writer().u32(0x00010000).u16(tags.length, ...searchParams(tags.length, 16));
	let offset = 12 + tags.length * 16;
	let headOffset = 0;
	for (const tag of tags) {
		const data = tables[tag];
		directory.tag(tag).u32(checksum(data), offset, data.length);
		if (tag === "head") headOffset = offset;
		offset += paddedLength(data.length);
	}
	const font = join([directory.result(), ...tags.flatMap(tag => {
		const data = tables[tag];
		return [data, new Uint8Array(paddedLength(data.length) - data.length)];
	})]);
	new DataView(font.buffer).setUint32(headOffset + 8, (0xb1b0afba - checksum(font)) >>> 0);
	return font;
}

function encodeGlyph(glyph: FontGlyph) {
	const points = glyph.contours.flat();
	let xMin = 0, xMax = 0, yMin = 0, yMax = 0;
	if (points.length) {
		xMin = xMax = points[0].x;
		yMin = yMax = points[0].y;
		for (const {x, y} of points) {
			xMin = Math.min(xMin, x); xMax = Math.max(xMax, x);
			yMin = Math.min(yMin, y); yMax = Math.max(yMax, y);
		}
	}
	const data = new Writer();
	if (points.length) {
		data.u16(glyph.contours.length, xMin, yMin, xMax, yMax);
		let end = -1;
		for (const contour of glyph.contours) data.u16(end += contour.length);
		data.u16(0); // No hinting instructions.
		for (const _ of points) data.u8(1); // On-curve points with signed 16-bit coordinate deltas.
		for (const axis of ["x", "y"] as const) {
			let previous = 0;
			for (const point of points) {
				data.u16(point[axis] - previous);
				previous = point[axis];
			}
		}
	}
	return {data: data.result(), xMin, xMax, yMin, yMax, advance: glyph.advance,
		points: points.length, contours: glyph.contours.length};
}

function characterMap(glyphs: readonly FontGlyph[]): Uint8Array {
	const codes = [...glyphs.map(glyph => glyph.codePoint), 0xffff];
	const count = codes.length;
	const subtable = new Writer().u16(4, 16 + count * 8, 0, count * 2, ...searchParams(count, 2));
	for (const code of codes) subtable.u16(code);
	subtable.u16(0);
	for (const code of codes) subtable.u16(code);
	codes.forEach((code, index) => subtable.u16(code === 0xffff ? 1 : index + 1 - code));
	for (const _ of codes) subtable.u16(0);
	const header = new Writer().u16(0, 2, 0, 3).u32(20).u16(3, 1).u32(20);
	return join([header.result(), subtable.result()]);
}

function names(family: string): Uint8Array {
	const postScript = family.replace(/[^a-z0-9]/gi, "").slice(0, 48) || "VibingSymbols";
	const values = [[1, family], [2, "Regular"], [3, `${postScript}-Regular`], [4, family],
		[5, "Version 1.0"], [6, `${postScript}-Regular`]] as const;
	const header = new Writer().u16(0, values.length, 6 + values.length * 12);
	const strings = new Writer();
	let offset = 0;
	for (const [id, value] of values) {
		header.u16(3, 1, 0x0409, id, value.length * 2, offset);
		for (let index = 0; index < value.length; index++) strings.u16(value.charCodeAt(index));
		offset += value.length * 2;
	}
	return join([header.result(), strings.result()]);
}

function bitmapTables(glyphs: readonly FontGlyph[]): Record<string, Uint8Array> {
	const images: {id: number; parts: Uint8Array[]; size: number; width: number}[] = [];
	glyphs.forEach(({bitmap, advance}, index) => {
		if (!bitmap) return;
		const bearingY = Math.round(ascent * bitmapSize / unitsPerEm);
		const advancePx = Math.round(advance * bitmapSize / unitsPerEm);
		const header = new Writer().u8(bitmapSize, bitmap.width, 0, bearingY, advancePx).u32(bitmap.png.length).result();
		images.push({id: index + 1, parts: [header, bitmap.png], size: header.length + bitmap.png.length, width: bitmap.width});
	});
	if (!images.length) return {};

	const cblc = new Writer().u16(3, 0).u32(1, 56, images.length * 24, images.length, 0);
	const width = Math.max(...images.map(image => image.width));
	const ascender = Math.round(ascent * bitmapSize / unitsPerEm);
	cblc.u8(ascender, ascender - bitmapSize, width, 1, 0, 0, 0, 0, 0, 0, 0, 0)
		.u8(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)
		.u16(images[0].id, images.at(-1)!.id).u8(bitmapSize, bitmapSize, 32, 1);
	images.forEach(({id}, index) => cblc.u16(id, id).u32(images.length * 8 + index * 16));
	let offset = 4;
	for (const image of images) {
		cblc.u16(1, 17).u32(offset, 0, image.size);
		offset += image.size;
	}
	return {CBLC: cblc.result(), CBDT: join([new Writer().u16(3, 0).result(), ...images.flatMap(image => image.parts)])};
}

export function buildFont(family: string, input: readonly FontGlyph[]): Uint8Array<ArrayBuffer> {
	if (!input.length) throw new Error("Add an SVG before building a font.");
	const glyphs = [...input].sort((a, b) => a.codePoint - b.codePoint);
	const shapes = [{codePoint: 0, advance: 0, contours: []}, ...glyphs].map(encodeGlyph);
	const xmin = Math.min(...shapes.map(shape => shape.xMin));
	const ymin = Math.min(...shapes.map(shape => shape.yMin));
	const xmax = Math.max(...shapes.map(shape => shape.xMax));
	const ymax = Math.max(...shapes.map(shape => shape.yMax));
	const advanceMax = Math.max(...shapes.map(shape => shape.advance));
	const head = new Writer().u32(0x00010000, 0x00010000, 0, 0x5f0f3cf5).u16(3, unitsPerEm)
		.u32(0, 0, 0, 0).u16(xmin, ymin, xmax, ymax, 0, 6, 2, 1, 0);
	const hhea = new Writer().u32(0x00010000).u16(ascent, -descent, 0, advanceMax, xmin,
		Math.min(...shapes.map(shape => shape.advance - shape.xMax)), xmax, 1, 0, 0, 0, 0, 0, 0, 0, shapes.length);
	const hmtx = new Writer();
	const loca = new Writer();
	const outlines: Uint8Array[] = [];
	let offset = 0;
	for (const shape of shapes) {
		hmtx.u16(shape.advance, shape.xMin);
		loca.u32(offset);
		const size = paddedLength(shape.data.length);
		outlines.push(shape.data, new Uint8Array(size - shape.data.length));
		offset += size;
	}
	loca.u32(offset);
	const maxp = new Writer().u32(0x00010000).u16(shapes.length,
		Math.max(...shapes.map(shape => shape.points)), Math.max(...shapes.map(shape => shape.contours)),
		0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0);
	const average = Math.round(glyphs.reduce((sum, glyph) => sum + glyph.advance, 0) / glyphs.length);
	const os2 = new Writer().u16(4, average, 400, 5, 0, 650, 600, 0, 75, 650, 600, 0, 350, 45, 250, 0)
		.u8(0, 0, 0, 0, 0, 0, 0, 0, 0, 0).u32(0, 1 << 28, 0, 0).tag("VIBE")
		.u16(0xc0, glyphs[0].codePoint, glyphs.at(-1)!.codePoint, ascent, -descent, 0, ascent, descent)
		.u32(0, 0).u16(0, 0, 0, 32, 1);
	const post = new Writer().u32(0x00030000, 0).u16(-75, 50).u32(0, 0, 0, 0, 0);
	return packTables({cmap: characterMap(glyphs), glyf: join(outlines), head: head.result(),
		hhea: hhea.result(), hmtx: hmtx.result(), loca: loca.result(), maxp: maxp.result(), name: names(family),
		"OS/2": os2.result(), post: post.result(), ...bitmapTables(glyphs)});
}
