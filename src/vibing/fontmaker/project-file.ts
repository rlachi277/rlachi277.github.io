import {isRecord, readProjectFile} from "../project-file.js";
import {readArtwork} from "./artwork.js";
import {slotCount, tokenFor, type Glyph} from "./project.js";

export async function readFontProject(file: File, maxFamilyLength: number): Promise<{family: string; sample: string; glyphs: Glyph[]}> {
	const project = await readProjectFile(file, "fontmaker");
	if (typeof project.family !== "string" || project.family.length > maxFamilyLength || typeof project.sample !== "string"
		|| !Array.isArray(project.glyphs) || project.glyphs.length > slotCount) throw new Error("The project is missing valid font settings or symbols.");
	const used = new Set<number>();
	const glyphs: Glyph[] = [];
	for (const entry of project.glyphs as unknown[]) {
		if (!isRecord(entry) || typeof entry.slot !== "number" || !Number.isInteger(entry.slot)
			|| entry.slot < 0 || entry.slot >= slotCount || used.has(entry.slot)
			|| typeof entry.name !== "string" || typeof entry.svg !== "string") {
			throw new Error("The project contains an invalid symbol or duplicate token slot.");
		}
		used.add(entry.slot);
		try {
			glyphs.push({...await readArtwork(entry.name, entry.svg), slot: entry.slot});
		} catch {
			throw new Error(`The SVG for ${tokenFor(entry.slot)} could not be opened.`);
		}
	}
	return {family: project.family, sample: project.sample, glyphs};
}
