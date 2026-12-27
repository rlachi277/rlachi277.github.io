import {ascent, bitmapSize, unitsPerEm, type FontGlyph, type Vertex} from "./font.js";
import {codePointFor, type Glyph, type GlyphInput} from "./project.js";

const svgNamespace = "http://www.w3.org/2000/svg";
const outlineSize = 256;

function parseSvg(svg: string): SVGSVGElement {
	const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
	const root = doc.documentElement;
	if (root.localName !== "svg" || doc.querySelector("parsererror")
		|| (root.namespaceURI && root.namespaceURI !== svgNamespace)) {
		throw new Error("Expected a valid SVG document.");
	}
	if (!root.namespaceURI) root.setAttribute("xmlns", svgNamespace);
	return root as unknown as SVGSVGElement;
}

function symmakerWidth(root: SVGSVGElement): number | undefined {
	const width = root.getAttribute("width") ?? "";
	const viewBox = (root.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
	const advance = Math.round(parseFloat(width) * unitsPerEm);
	if (!width.endsWith("em") || root.getAttribute("height") !== "1em" || viewBox.length !== 4
		|| viewBox[0] !== 0 || viewBox[1] !== 0 || viewBox[2] !== advance || viewBox[3] !== unitsPerEm
		|| !/vertical-align\s*:\s*-0\.11em\b/.test(root.getAttribute("style") ?? "")
		|| advance < 100 || advance > 1950) return undefined;
	return advance;
}

export function svgUrl(svg: string): string {
	return URL.createObjectURL(new Blob([svg], {type: "image/svg+xml"}));
}

async function useImage<T>(svg: string, render: (image: HTMLImageElement) => T | Promise<T>): Promise<T> {
	const url = svgUrl(svg);
	try {
		const image = new Image();
		image.src = url;
		await image.decode();
		return await render(image);
	} finally {
		URL.revokeObjectURL(url);
	}
}

export async function readArtwork(name: string, text: string): Promise<GlyphInput> {
	const root = parseSvg(text);
	const svg = new XMLSerializer().serializeToString(root);
	await useImage(svg, async () => undefined);
	return {name, svg, symmakerAdvance: symmakerWidth(root)};
}

export async function readArtworkFile(file: File): Promise<GlyphInput> {
	const bytes = new Uint8Array(await file.arrayBuffer());
	const utf16LE = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0x3c && bytes[1] === 0);
	const utf16BE = (bytes[0] === 0xfe && bytes[1] === 0xff) || (bytes[0] === 0 && bytes[1] === 0x3c);
	const header = new TextDecoder().decode(bytes.subarray(0, 160));
	const declaredEncoding = header.match(/^\s*<\?xml\b[^?]*\bencoding\s*=\s*["']([^"']+)["']/i)?.[1];
	const decoder = new TextDecoder(utf16LE ? "utf-16le" : utf16BE ? "utf-16be" : declaredEncoding);
	return readArtwork(file.name, decoder.decode(bytes));
}

function traceMask(image: ImageData, threshold: number, size: number): Vertex[][] {
	const {width, height, data} = image;
	const stride = width + 1;
	// Each vertex records its outgoing edges. Walk clockwise around the painted pixels.
	const edges = new Uint8Array(stride * (height + 1));
	const painted = (x: number, y: number) => x >= 0 && x < width && y >= 0 && y < height
		&& data[(y * width + x) * 4 + 3] >= threshold;
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			if (!painted(x, y)) continue;
			const topLeft = y * stride + x;
			if (!painted(x, y - 1)) edges[topLeft] |= 1;
			if (!painted(x + 1, y)) edges[topLeft + 1] |= 2;
			if (!painted(x, y + 1)) edges[topLeft + stride + 1] |= 4;
			if (!painted(x - 1, y)) edges[topLeft + stride] |= 8;
		}
	}

	const steps = [1, stride, -1, -stride];
	const factor = unitsPerEm / size;
	const contours: Vertex[][] = [];
	for (let start = 0; start < edges.length; start++) {
		while (edges[start]) {
			const contour: Vertex[] = [];
			let vertex = start;
			let incoming = 3;
			do {
				// Prefer a right turn where two painted regions touch at a corner.
				let direction = (incoming + 1) % 4;
				while (!(edges[vertex] & (1 << direction))) direction = (direction + 3) % 4;
				if (vertex === start || direction !== incoming) {
					contour.push({x: Math.round((vertex % stride) * factor),
						y: Math.round(ascent - Math.floor(vertex / stride) * factor)});
				}
				edges[vertex] &= ~(1 << direction);
				vertex += steps[direction];
				incoming = direction;
			} while (vertex !== start);
			if (contour.length >= 3) contours.push(contour);
		}
	}
	return contours;
}

export function withGlyphImage<T>(glyph: GlyphInput, render: (image: HTMLImageElement) => T | Promise<T>): Promise<T> {
	const root = parseSvg(glyph.svg);
	if (glyph.symmakerAdvance) {
		root.setAttribute("width", String(glyph.symmakerAdvance));
		root.setAttribute("height", String(unitsPerEm));
	}
	return useImage(new XMLSerializer().serializeToString(root), render);
}

export function rasterizeGlyph(glyph: Glyph): Promise<FontGlyph> {
	return withGlyphImage(glyph, async image => {
		const aspect = image.naturalWidth / image.naturalHeight;
		if (!Number.isFinite(aspect) || aspect <= 0) throw new Error("The SVG has no visible size.");
		const advance = glyph.symmakerAdvance ?? Math.max(120, Math.min(1950, Math.round(800 * aspect + 80)));
		const artWidth = glyph.symmakerAdvance ?? Math.min(advance - 80, 800 * aspect);
		const artHeight = glyph.symmakerAdvance ? unitsPerEm : artWidth / aspect;
		const x = (advance - artWidth) / 2;
		const y = (unitsPerEm - artHeight) / 2;
		const canvas = document.createElement("canvas");
		const ctx = canvas.getContext("2d", {willReadFrequently: true})!;
		const raster = (size: number) => {
			const scale = size / unitsPerEm;
			canvas.width = Math.ceil(advance * scale);
			canvas.height = size;
			ctx.drawImage(image, x * scale, y * scale, artWidth * scale, artHeight * scale);
			return ctx.getImageData(0, 0, canvas.width, canvas.height);
		};
		let imageData = raster(outlineSize);
		let maxAlpha = 0;
		const {data} = imageData;
		// Preserve arbitrary artwork's color and transparency. Symmaker's black SVGs
		// use the outline so their ink follows the page text color.
		let bitmap = !glyph.symmakerAdvance;
		for (let i = 0; i < data.length; i += 4) {
			maxAlpha = Math.max(maxAlpha, data[i + 3]);
			bitmap ||= data[i + 3] >= 16 && Math.max(data[i], data[i + 1], data[i + 2]) >= 16;
		}
		if (maxAlpha === 0) throw new Error("The SVG drew no visible artwork.");
		const threshold = Math.min(128, Math.max(1, Math.floor(maxAlpha / 2)));
		let size = outlineSize;
		let contours = traceMask(imageData, threshold, size);
		while (contours.reduce((count, contour) => count + contour.length, 0) > 60000) {
			size /= 2;
			imageData = raster(size);
			contours = traceMask(imageData, threshold, size);
		}
		const result: FontGlyph = {codePoint: codePointFor(glyph.slot), advance, contours};
		if (bitmap) {
			raster(bitmapSize);
			const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve));
			if (blob) result.bitmap = {width: canvas.width, png: new Uint8Array(await blob.arrayBuffer())};
		}
		return result;
	});
}
