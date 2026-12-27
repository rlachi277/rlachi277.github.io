const projectNames = {fontmaker: "Font Maker", symmaker: "Symmaker"} as const;
type ProjectFormat = keyof typeof projectNames;

export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function readProjectFile(file: File, format: ProjectFormat): Promise<Record<string, unknown>> {
	const name = projectNames[format];
	const text = await file.text();
	let project: unknown;
	try {
		project = JSON.parse(text);
	} catch {
		throw new Error(`Choose a ${name} project JSON file.`);
	}
	if (!isRecord(project) || project.format !== format) throw new Error(`Choose a ${name} project JSON file.`);
	if (project.version !== 1) throw new Error(`This ${name} project uses an unsupported version.`);
	return project;
}

export function downloadProject(format: ProjectFormat, project: object): void {
	const blob = new Blob([JSON.stringify({format, version: 1, ...project}, null, 2) + "\n"], {type: "application/json"});
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = url;
	link.download = `${format}-project.json`;
	link.click();
	window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
