import {downloadProject} from "../project-file.js";
import {readArtworkFile, rasterizeGlyph, svgUrl} from "./artwork.js";
import {buildChart} from "./chart.js";
import {buildFont, unitsPerEm, type FontGlyph} from "./font.js";
import {readFontProject} from "./project-file.js";
import {addGlyphs, codePointFor, listGlyphs, removeGlyph, replaceGlyphs, tokenFor, watchProject, type Glyph} from "./project.js";
import {replaceTokens, type TokenMap} from "./replace-symbols.js";

const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const upload = get<HTMLInputElement>("svg-files");
const drop = get("upload-zone");
const list = get<HTMLUListElement>("glyphs");
const libraryStatus = get("library-status");
const chart = get<HTMLButtonElement>("chart");
const family = get<HTMLInputElement>("family");
const build = get<HTMLButtonElement>("build");
const buildStatus = get("build-status");
const downloads = get("downloads");
const fontLink = get<HTMLAnchorElement>("font-download");
const mapLink = get<HTMLAnchorElement>("map-download");
const sample = get<HTMLTextAreaElement>("sample");
const converted = get<HTMLTextAreaElement>("converted");
const copyConverted = get<HTMLButtonElement>("copy-converted");
const converterStatus = get("converter-status");
const openProjectButton = get<HTMLButtonElement>("open-project");
const saveProjectButton = get<HTMLButtonElement>("save-project");
const projectFile = get<HTMLInputElement>("project-file");
const projectStatus = get("project-status");

let glyphs: Glyph[] = [];
let thumbnailUrls: string[] = [];
let resultUrls: string[] = [];
let version = 0;
let loadingProject = 0;
let busy = false;
let openingProject = false;
let pendingLibraryEdits = 0;
let loadedFont: FontFace | undefined;
let manifest: TokenMap | undefined;
const rendered = new Map<number, {source: string; glyph: FontGlyph}>();

function updateConversion(): void {
	const mappings = glyphs.map(({slot}) => ({token: tokenFor(slot), codePoint: codePointFor(slot)}));
	converted.value = replaceTokens(sample.value, mappings);
	converted.style.setProperty("--generated-family", manifest ? JSON.stringify(manifest.family) : "");
	copyConverted.disabled = !converted.value;
	converterStatus.textContent = "";
}

function updateBuildButton(): void {
	build.disabled = busy || openingProject || !glyphs.length || !family.value.trim();
}

function updateProjectButtons(): void {
	openProjectButton.disabled = saveProjectButton.disabled = openingProject || pendingLibraryEdits > 0;
	upload.disabled = openingProject;
	updateBuildButton();
}

function invalidate(): void {
	version++;
	if (loadedFont) document.fonts.delete(loadedFont);
	loadedFont = undefined;
	manifest = undefined;
	for (const url of resultUrls) URL.revokeObjectURL(url);
	resultUrls = [];
	downloads.hidden = true;
	buildStatus.textContent = "";
	updateConversion();
	updateBuildButton();
}

function drawLibrary(): void {
	for (const url of thumbnailUrls) URL.revokeObjectURL(url);
	thumbnailUrls = [];
	get("glyph-count").textContent = `${glyphs.length} ${glyphs.length === 1 ? "symbol" : "symbols"}`;
	list.replaceChildren();
	for (const glyph of glyphs) {
		const row = document.createElement("li");
		const thumb = document.createElement("span");
		thumb.className = "thumbnail";
		const image = document.createElement("img");
		const src = svgUrl(glyph.svg);
		thumbnailUrls.push(src);
		image.src = src;
		image.alt = "";
		thumb.append(image);

		const info = document.createElement("div");
		info.className = "glyph-info";
		const token = document.createElement("code");
		token.textContent = tokenFor(glyph.slot);
		const name = document.createElement("span");
		name.textContent = glyph.name;
		name.title = glyph.name;
		info.append(token, name);
		if (glyph.symmakerAdvance) {
			const size = document.createElement("small");
			size.textContent = `Symmaker · ${glyph.symmakerAdvance / unitsPerEm}em`;
			info.append(size);
		}

		const remove = document.createElement("button");
		remove.type = "button";
		remove.className = "remove";
		remove.setAttribute("aria-label", `Remove ${tokenFor(glyph.slot)}`);
		remove.textContent = "×";
		remove.onclick = async () => {
			if (openingProject) return;
			remove.disabled = true;
			pendingLibraryEdits++;
			updateProjectButtons();
			try {
				await removeGlyph(glyph.slot);
				await refresh();
			} catch (error) {
				libraryStatus.textContent = `Could not remove the symbol. ${message(error)}`;
				remove.disabled = false;
			} finally {
				pendingLibraryEdits--;
				updateProjectButtons();
			}
		};
		row.append(thumb, info, remove);
		list.append(row);
	}
}

function message(error: unknown): string {
	return error instanceof Error ? error.message : String(error ?? "");
}

async function refresh(): Promise<void> {
	const request = ++loadingProject;
	try {
		const next = await listGlyphs();
		if (request !== loadingProject) return;
		glyphs = next;
		for (const [slot, value] of rendered) {
			if (glyphs.find(glyph => glyph.slot === slot)?.svg !== value.source) rendered.delete(slot);
		}
		invalidate();
		drawLibrary();
	} catch (error) {
		libraryStatus.textContent = `Could not open the symbol project. ${message(error)}`;
	}
}

async function importFiles(files: readonly File[]): Promise<void> {
	if (!files.length || openingProject) return;
	pendingLibraryEdits++;
	updateProjectButtons();
	const added = [];
	const failed: string[] = [];
	for (const file of files) {
		try {
			added.push(await readArtworkFile(file));
		} catch (error) {
			failed.push(`${file.name}: ${message(error)}`);
		}
	}
	try {
		if (added.length) {
			await addGlyphs(added);
			await refresh();
		}
		libraryStatus.textContent = failed.length ? failed.join("\n") : `Added ${added.length} ${added.length === 1 ? "symbol" : "symbols"}.`;
	} catch (error) {
		libraryStatus.textContent = message(error);
	} finally {
		pendingLibraryEdits--;
		updateProjectButtons();
	}
}

upload.addEventListener("change", () => {
	const files = Array.from(upload.files ?? []);
	upload.value = "";
	void importFiles(files);
});
drop.addEventListener("dragover", event => {
	event.preventDefault();
	drop.classList.add("dropping");
});
drop.addEventListener("dragleave", () => drop.classList.remove("dropping"));
drop.addEventListener("drop", event => {
	event.preventDefault();
	drop.classList.remove("dropping");
	void importFiles(Array.from(event.dataTransfer?.files ?? []));
});
family.addEventListener("input", invalidate);
sample.addEventListener("input", updateConversion);

saveProjectButton.addEventListener("click", async () => {
	try {
		const settings = {family: family.value, sample: sample.value};
		const projectGlyphs = (await listGlyphs()).map(({name, svg, slot}) => ({name, svg, slot}));
		downloadProject("fontmaker", {...settings, glyphs: projectGlyphs});
		projectStatus.textContent = "Project saved.";
	} catch (error) {
		projectStatus.textContent = `Could not save the project. ${message(error)}`;
	}
});

openProjectButton.addEventListener("click", () => projectFile.click());
projectFile.addEventListener("change", async () => {
	const file = projectFile.files?.[0];
	projectFile.value = "";
	if (!file || openingProject || pendingLibraryEdits) return;
	openingProject = true;
	updateProjectButtons();
	projectStatus.textContent = "Reading project…";
	try {
		const project = await readFontProject(file, family.maxLength);
		const hasWork = (await listGlyphs()).length || family.value !== family.defaultValue || sample.value !== sample.defaultValue;
		if (hasWork && !window.confirm("Replace the current Font Maker project with this file?")) {
			projectStatus.textContent = "Project kept.";
			return;
		}
		await replaceGlyphs(project.glyphs);
		family.value = project.family;
		sample.value = project.sample;
		libraryStatus.textContent = "";
		await refresh();
		projectStatus.textContent = "Project opened.";
	} catch (error) {
		projectStatus.textContent = `Could not open the project. ${message(error)}`;
	} finally {
		openingProject = false;
		updateProjectButtons();
	}
});

copyConverted.addEventListener("click", async () => {
	try {
		await navigator.clipboard.writeText(converted.value);
		converterStatus.textContent = "Converted text copied.";
	} catch {
		converted.focus();
		converted.select();
		converterStatus.textContent = "Press Ctrl+C or ⌘C to copy the selected text.";
	}
});

chart.addEventListener("click", async () => {
	chart.disabled = true;
	libraryStatus.textContent = "Preparing the symbol chart…";
	try {
		const image = await buildChart(glyphs);
		const url = URL.createObjectURL(image);
		const link = document.createElement("a");
		link.download = "symbols-000-199.png";
		link.href = url;
		link.click();
		window.setTimeout(() => URL.revokeObjectURL(url), 1000);
		libraryStatus.textContent = "Symbol chart downloaded.";
	} catch (error) {
		libraryStatus.textContent = message(error);
	} finally {
		chart.disabled = false;
	}
});

build.addEventListener("click", async () => {
	const requested = version;
	const input = glyphs;
	const name = family.value.trim();
	busy = true;
	updateBuildButton();
	buildStatus.textContent = "Building font…";
	try {
		const outlines: FontGlyph[] = [];
		for (const [index, item] of input.entries()) {
			if (version !== requested) return;
			buildStatus.textContent = `Preparing ${index + 1} of ${input.length} symbols…`;
			const cached = rendered.get(item.slot);
			if (cached?.source === item.svg) outlines.push(cached.glyph);
			else {
				try {
					const glyph = await rasterizeGlyph(item);
					rendered.set(item.slot, {source: item.svg, glyph});
					outlines.push(glyph);
				} catch (error) {
					throw new Error(`${tokenFor(item.slot)} ${item.name}: ${message(error)}`);
				}
			}
		}
		const bytes = buildFont(name, outlines);
		const face = await new FontFace(name, bytes).load();
		if (version !== requested) return;
		invalidate();
		document.fonts.add(face);
		loadedFont = face;
		const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "symbols";
		manifest = {family: name, font: `${slug}.ttf`, glyphs: input.map((item, index) => ({
			token: tokenFor(item.slot), codePoint: codePointFor(item.slot), source: item.name,
			advanceEm: outlines[index].advance / unitsPerEm,
		}))};
		const fontUrl = URL.createObjectURL(new Blob([bytes], {type: "font/ttf"}));
		const mapUrl = URL.createObjectURL(new Blob([JSON.stringify(manifest, null, 2) + "\n"], {type: "application/json"}));
		resultUrls = [fontUrl, mapUrl];
		fontLink.href = fontUrl;
		fontLink.download = manifest.font;
		mapLink.href = mapUrl;
		mapLink.download = "symbols.json";
		downloads.hidden = false;
		buildStatus.textContent = "Font ready.";
		updateConversion();
	} catch (error) {
		if (version === requested) buildStatus.textContent = message(error);
	} finally {
		busy = false;
		updateBuildButton();
	}
});

watchProject(() => void refresh());
void refresh();
