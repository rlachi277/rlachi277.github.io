import {isRecord, readProjectFile} from "../project-file.js";
import {same, tangentErrors, tangentReference, tangentResolver, type End, type Kind, type Point, type Snap, type SnapGuide,
	type Stroke, type TextSize} from "./geometry.js";

export type OriginReference = {stroke: number; part: End | "center"};
export type ProjectGuide = Omit<SnapGuide, "origin"> & {origin?: OriginReference};
export type SymmakerProject = {
	width: number;
	exportSize: TextSize;
	tool: Kind | "select";
	clockwise: boolean;
	selected?: number;
	nextId: number;
	strokes: Stroke[];
	draft: Point[];
	snap: Pick<Snap, "mode" | "spacing"> & {origin?: OriginReference; guides: [ProjectGuide, ProjectGuide]};
};

const draftLimits = {select: 0, point: 0, line: 1, bezier: 3, arc: 2} as const;
const ends = ["a", "b"] as const;
const isId = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;

function isPoint(value: unknown): value is Point {
	return isRecord(value) && typeof value.x === "number" && Math.abs(value.x) <= Number.MAX_SAFE_INTEGER
		&& typeof value.y === "number" && Math.abs(value.y) <= Number.MAX_SAFE_INTEGER;
}

function isStroke(value: unknown): value is Stroke {
	if (!isRecord(value) || !isId(value.id) || !isPoint(value.a) || !isPoint(value.b)) return false;
	if (value.kind === "point") return same(value.a, value.b);
	if (same(value.a, value.b)) return false;
	if (value.kind === "line") return true;
	if (value.kind === "bezier") {
		const {tangents} = value;
		return isPoint(value.c1) && isPoint(value.c2) && (tangents === undefined || (isRecord(tangents)
			&& ends.every(end => tangents[end] === undefined || isId(tangents[end]))));
	}
	return value.kind === "arc" && isPoint(value.center) && typeof value.clockwise === "boolean"
		&& (value.tangent === undefined || (isRecord(value.tangent) && isId(value.tangent.stroke)
			&& (value.tangent.end === "a" || value.tangent.end === "b")));
}

function isOrigin(value: unknown): value is OriginReference | undefined {
	return value === undefined || (isRecord(value) && isId(value.stroke)
		&& (value.part === "a" || value.part === "b" || value.part === "center"));
}

function isGuide(value: unknown): value is ProjectGuide {
	return isRecord(value) && (value.kind === "line" || value.kind === "circle") && isOrigin(value.origin)
		&& typeof value.angle === "number" && value.angle >= 0 && value.angle <= 180
		&& typeof value.radius === "number" && value.radius >= 0 && value.radius <= Number.MAX_SAFE_INTEGER;
}

function isSnap(value: unknown): value is SymmakerProject["snap"] {
	return isRecord(value) && (value.mode === "off" || value.mode === "grid" || value.mode === "guides")
		&& (value.spacing === "8" || value.spacing === "10" || value.spacing === "12") && isOrigin(value.origin)
		&& Array.isArray(value.guides) && value.guides.length === 2 && isGuide(value.guides[0]) && isGuide(value.guides[1]);
}

function isTool(value: unknown): value is SymmakerProject["tool"] {
	return typeof value === "string" && Object.hasOwn(draftLimits, value);
}

function isListOf<T>(value: unknown, accepts: (entry: unknown) => entry is T): value is T[] {
	return Array.isArray(value) && value.every(accepts);
}

export async function readSymmakerProject(file: File): Promise<SymmakerProject> {
	const {width, exportSize, tool, clockwise, selected, nextId, strokes, draft, snap} = await readProjectFile(file, "symmaker");
	if (typeof width !== "number" || ![0.5, 0.75, 1, 1.5, 2].includes(width) || (exportSize !== "large" && exportSize !== "small")
		|| !isTool(tool) || typeof clockwise !== "boolean" || !isSnap(snap) || !isId(nextId) || nextId >= Number.MAX_SAFE_INTEGER) {
		throw new Error("The project contains invalid drawing settings.");
	}
	if (!isListOf(strokes, isStroke) || !isListOf(draft, isPoint) || draft.length > draftLimits[tool]
		|| (draft.length >= 2 && same(draft[0], draft[1])) || (draft.length === 3 && same(draft[0], draft[2]))) {
		throw new Error("The project contains invalid stroke geometry.");
	}
	const byId = new Map(strokes.map(stroke => [stroke.id, stroke]));
	if (byId.size !== strokes.length || (selected !== undefined && (!isId(selected) || !byId.has(selected)))
		|| strokes.some(stroke => stroke.id >= nextId || ends.some(end => (tangentReference(stroke, end) ?? 0) >= nextId))) {
		throw new Error("The project contains invalid stroke IDs.");
	}
	for (const origin of [snap.origin, ...snap.guides.map(guide => guide.origin)]) {
		if (!origin) continue;
		const stroke = byId.get(origin.stroke);
		if (!stroke || (origin.part === "center" && stroke.kind !== "arc")) throw new Error("The project contains an invalid snap origin.");
	}
	const issue = tangentResolver(strokes).issue();
	if (issue) throw new Error(tangentErrors[issue]);
	return {width, exportSize, tool, clockwise, selected, nextId, strokes, draft, snap};
}
