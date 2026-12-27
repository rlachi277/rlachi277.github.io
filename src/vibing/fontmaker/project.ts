export type GlyphInput = {name: string; svg: string; symmakerAdvance?: number};
export type Glyph = GlyphInput & {slot: number};

export const slotCount = 1000;
export const tokenFor = (slot: number) => `[${String(slot).padStart(3, "0")}]`;
export const codePointFor = (slot: number) => 0xe000 + slot;

const changes = new BroadcastChannel("vibing-fontmaker");
let database: Promise<IDBDatabase> | undefined;

function openProject(): Promise<IDBDatabase> {
	return database ??= new Promise((resolve, reject) => {
		const open = indexedDB.open("vibing-fontmaker", 1);
		open.onupgradeneeded = () => open.result.createObjectStore("glyphs", {keyPath: "slot"});
		open.onsuccess = () => resolve(open.result);
		open.onerror = () => reject(open.error);
	});
}

export async function listGlyphs(): Promise<Glyph[]> {
	const db = await openProject();
	return new Promise((resolve, reject) => {
		const request = db.transaction("glyphs").objectStore("glyphs").getAll();
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}

export async function addGlyphs(inputs: readonly GlyphInput[]): Promise<Glyph[]> {
	if (!inputs.length) return [];
	const db = await openProject();
	return new Promise((resolve, reject) => {
		const transaction = db.transaction("glyphs", "readwrite");
		const store = transaction.objectStore("glyphs");
		const request = store.getAllKeys();
		let added: Glyph[] = [];
		let error: Error | undefined;
		request.onsuccess = () => {
			const used = new Set(request.result);
			const available = Array.from({length: slotCount}, (_, slot) => slot).filter(slot => !used.has(slot));
			if (inputs.length > available.length) {
				error = new Error(`There is room for ${available.length} more symbols.`);
				transaction.abort();
				return;
			}
			added = inputs.map((input, index) => ({...input, slot: available[index]}));
			for (const glyph of added) store.add(glyph);
		};
		transaction.oncomplete = () => {
			changes.postMessage("updated");
			resolve(added);
		};
		transaction.onabort = () => reject(error ?? transaction.error);
	});
}

export async function removeGlyph(slot: number): Promise<void> {
	const db = await openProject();
	return new Promise((resolve, reject) => {
		const transaction = db.transaction("glyphs", "readwrite");
		transaction.objectStore("glyphs").delete(slot);
		transaction.oncomplete = () => {
			changes.postMessage("updated");
			resolve();
		};
		transaction.onabort = () => reject(transaction.error);
	});
}

export async function replaceGlyphs(glyphs: readonly Glyph[]): Promise<void> {
	const db = await openProject();
	return new Promise((resolve, reject) => {
		const transaction = db.transaction("glyphs", "readwrite");
		const store = transaction.objectStore("glyphs");
		transaction.oncomplete = () => {
			changes.postMessage("updated");
			resolve();
		};
		transaction.onabort = () => reject(transaction.error);
		store.clear();
		for (const glyph of glyphs) store.add(glyph);
	});
}

export function watchProject(update: () => void): void {
	changes.addEventListener("message", update);
}
