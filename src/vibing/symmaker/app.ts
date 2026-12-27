import {
	add, angleGuide, bisector, canvasHeight, canvasLayout, clamp, distance, fixedCoordinate,
	gridCoordinates, gridLayout, guideDragTargets, handleKeys, inside, joins, middle, moveEndpoint, number, path, project, same, scale,
	snapArcCenter, snapPoint, snapTangentHandle, subtract, svgMarkup, tangentErrors, tangentReference, tangentResolver, withTangent,
	type Axis, type End, type FontFit, type GridSpacing, type Kind, type Point, type Shape, type Snap, type SnapGuide, type SnapResult,
	type Stroke, type TextSize,
} from "./geometry.js";
import {readArtwork} from "../fontmaker/artwork.js";
import {addGlyphs, tokenFor} from "../fontmaker/project.js";
import {downloadProject} from "../project-file.js";
import {readSymmakerProject, type OriginReference, type ProjectGuide, type SymmakerProject} from "./project-file.js";

function get<T extends Element>(id: string): T {
	return document.querySelector<T>(`#${id}`)!;
}

const board = get<SVGSVGElement>("board");
const boardFrame = get<HTMLDivElement>("board-frame");
const artwork = get<SVGGElement>("artwork");
const guides = get<SVGGElement>("guides");
const gridGuides = get<SVGGElement>("grid-guides");
const draftLayer = get<SVGGElement>("draft");
const pointsLayer = get<SVGGElement>("points");
const dragGuides = get<SVGGElement>("drag-guides");
const cursor = get<SVGGElement>("cursor");
const hint = get<HTMLParagraphElement>("drawing-hint");
const coordinates = get<HTMLOutputElement>("coordinates");
const snapSelect = get<HTMLSelectElement>("snap");
const gridOptions = get<HTMLFieldSetElement>("grid-options");
const guideOptions = get<HTMLDivElement>("guide-options");
const strokeSelect = get<HTMLSelectElement>("stroke-select");
const arcSweep = get<HTMLSelectElement>("arc-sweep");
const tangents = get<HTMLDivElement>("tangents");
const remove = get<HTMLButtonElement>("remove");
const undo = get<HTMLButtonElement>("undo");
const redo = get<HTMLButtonElement>("redo");
const download = get<HTMLButtonElement>("download");
const copy = get<HTMLButtonElement>("copy");
const sendToFontMaker = get<HTMLButtonElement>("send-to-fontmaker");
const exportSize = get<HTMLSelectElement>("export-size");
const source = get<HTMLTextAreaElement>("source");
const exportStatus = get<HTMLParagraphElement>("export-status");
const sourceDetails = get<HTMLDetailsElement>("source-details");
const example = get<HTMLButtonElement>("example");
const draftSweep = get<HTMLButtonElement>("draft-sweep");
const cancel = get<HTMLButtonElement>("cancel");
const widthSelect = get<HTMLSelectElement>("symbol-width");
const specimen = get<HTMLDivElement>("specimen");
const previews = {large: get<HTMLSpanElement>("preview-large"), small: get<HTMLSpanElement>("preview-small")};
const exportsBySize: Record<TextSize, string> = {large: "", small: ""};
const toolButtons = document.querySelectorAll<HTMLButtonElement>("[data-tool]");
const openProjectButton = get<HTMLButtonElement>("open-project");
const saveProjectButton = get<HTMLButtonElement>("save-project");
const projectFile = get<HTMLInputElement>("project-file");
const projectStatus = get<HTMLParagraphElement>("project-status");

const names: Record<Kind, string> = {point: "Point", line: "Line", bezier: "Bézier", arc: "Arc"};
const placeHints: Record<Kind, string[]> = {
	point: ["Place a point."],
	line: ["Place the start point.", "Place the end point."],
	bezier: ["Place the start point.", "Place the end point.", "Place the start handle.", "Place the end handle."],
	arc: ["Place the start point.", "Place the end point.", "Place the center on the dashed bisector."],
};
const snap: Snap = {
	mode: "grid", spacing: gridOptions.querySelector<HTMLInputElement>("input:checked")!.value as GridSpacing,
	guides: [{kind: "line", angle: 0, radius: 25}, {kind: "circle", angle: 0, radius: 25}],
};
// Metrics in thousandths of an em from representative Pretendard GOV Regular Hangul syllables.
const fontFit: FontFit = {advance: 864, sideBearing: 27, top: 104, bottom: 970, stroke: 76, descent: 110};
const maxCanvasWidth = canvasLayout(fontFit, 2).width;
const history: Stroke[][] = [];
const future: Stroke[][] = [];
const coarsePointer = window.matchMedia("(pointer: coarse)");
const ends = ["a", "b"] as const;

type DragTarget = {
	original: Point;
	stroke: number;
} & ({kind: "endpoint"} | {kind: "handle"; end: End; axis?: Axis} | {kind: "center"; axis: Axis});

type DragPreview = SnapResult & {strokes: Stroke[]};
type PointDrag = DragTarget & {
	pointerId: number;
	press: Point;
	offset: Point;
	active: boolean;
	preview?: DragPreview;
};

const guideIndexes = [0, 1] as const;
type GuideIndex = typeof guideIndexes[number];
type OriginKey = "grid" | GuideIndex;
type OriginChoice = OriginKey | "both";
type Picker = {kind: "origin"; key: OriginChoice} | {kind: "radius" | "toward" | "perpendicular"; index: GuideIndex};
type OriginCandidate = OriginReference & {point: Point};
const originKeys = ["grid", ...guideIndexes] as const;
const snapAnchors: Partial<Record<OriginKey, OriginCandidate>> = {};
const guideControls = guideIndexes.map(index => {
	const id = `guide-${index + 1}`;
	const guide = snap.guides[index];
	const group = document.createElement("fieldset");
	group.className = `field guide-settings ${id}`;
	group.innerHTML = `
		<legend>Guide ${index + 1}</legend>
		<div class="field">
			<label for="${id}-type">Type</label>
			<select id="${id}-type"><option value="line">Line</option><option value="circle">Circle</option></select>
		</div>
		<div class="field">
			<label for="${id}-origin">Origin</label>
			<div class="joined">
				<select id="${id}-origin"><option value="center">Image center</option></select>
				<button id="${id}-pick-origin" type="button" aria-label="Pick origin for guide ${index + 1}" aria-pressed="false" disabled>Pick point</button>
			</div>
		</div>
		<div id="${id}-radius-fields" class="field">
			<label for="${id}-radius">Radius</label>
			<div class="number-field">
				<input id="${id}-radius" type="number" min="0" step="any" value="${guide.radius}" aria-describedby="${id}-radius-units">
				<span id="${id}-radius-units">% of canvas height</span>
			</div>
			<button id="${id}-pick-radius" class="radius-pick" type="button" aria-pressed="false">Pick radius point</button>
		</div>
		<div id="${id}-angle-fields" class="field">
			<label for="${id}-angle">Angle</label>
			<div class="number-field">
				<input id="${id}-angle" type="number" min="0" max="180" step="any" value="${guide.angle}" aria-describedby="${id}-angle-units">
				<span id="${id}-angle-units">° counterclockwise from +x</span>
			</div>
			<div class="angle-actions">
				<button id="${id}-pick-toward" type="button" aria-pressed="false">Toward point</button>
				<button id="${id}-pick-perpendicular" type="button" aria-pressed="false">Perpendicular</button>
			</div>
		</div>`;
	guideOptions.append(group);
	return {
		index, guide, type: get<HTMLSelectElement>(`${id}-type`),
		origin: get<HTMLSelectElement>(`${id}-origin`), originButton: get<HTMLButtonElement>(`${id}-pick-origin`),
		radius: get<HTMLInputElement>(`${id}-radius`), angle: get<HTMLInputElement>(`${id}-angle`),
		radiusFields: get<HTMLDivElement>(`${id}-radius-fields`), angleFields: get<HTMLDivElement>(`${id}-angle-fields`),
		radiusButton: get<HTMLButtonElement>(`${id}-pick-radius`), towardButton: get<HTMLButtonElement>(`${id}-pick-toward`),
		perpendicularButton: get<HTMLButtonElement>(`${id}-pick-perpendicular`),
	};
});
const originControls: {key: OriginChoice; select: HTMLSelectElement; button: HTMLButtonElement}[] = [
	{key: "grid", select: get("origin"), button: get("pick-origin")},
	{key: "both", select: get("shared-origin"), button: get("pick-shared-origin")},
	...guideControls.map(control => ({key: control.index, select: control.origin, button: control.originButton})),
];
const pickControls: {pick: Picker; button: HTMLButtonElement}[] = [
	...originControls.map(({key, button}) => ({pick: {kind: "origin" as const, key}, button})),
	...guideControls.flatMap(({index, radiusButton, towardButton, perpendicularButton}) => [
		{pick: {kind: "radius" as const, index}, button: radiusButton},
		{pick: {kind: "toward" as const, index}, button: towardButton},
		{pick: {kind: "perpendicular" as const, index}, button: perpendicularButton},
	]),
];

let strokes: Stroke[] = [];
let draft: Point[] = [];
let tool: Kind | "select" = "line";
let selected: number | undefined;
let nextId = 1;
let clockwise = false;
let picking: Picker | undefined;
let pointer: Point | undefined;
let connectEndpoint = true;
let keyboardPoint = middle;
let drawingError = "";
let widthMultiplier = Number(widthSelect.value);
let canvas = canvasLayout(fontFit, widthMultiplier);
let pointDrag: PointDrag | undefined;
let suppressBoardClick = false;
let sendingToFontMaker = false;

function selectedStroke(): Stroke | undefined {
	return strokes.find(stroke => stroke.id === selected);
}

function displayedStrokes(): Stroke[] {
	return pointDrag?.preview?.strokes ?? strokes;
}

function displayedSelection(): number | undefined {
	return pointDrag?.active ? pointDrag.stroke : selected;
}

function endpointOrigins(items: Stroke[]): OriginCandidate[] {
	const points: OriginCandidate[] = [];
	for (const stroke of items) {
		for (const part of ends) {
			const point = stroke[part];
			if (!points.some(other => same(point, other.point))) points.push({stroke: stroke.id, part, point});
		}
	}
	return points;
}

function endpoints(items = strokes): Point[] {
	return endpointOrigins(items).map(origin => origin.point);
}

function originCandidates(): OriginCandidate[] {
	const candidates = endpointOrigins(strokes);
	const tangency = tangentResolver(strokes);
	for (const stroke of strokes) {
		if (stroke.kind !== "arc") continue;
		const resolved = tangency.shape(stroke);
		if (resolved.kind === "arc") candidates.push({stroke: stroke.id, part: "center", point: resolved.center});
	}
	return candidates;
}

function pointHitRadius(): number {
	return (coarsePointer.matches ? 15 : 10) / board.getScreenCTM()!.a;
}

function pickSnapOrigin(at: Point): OriginCandidate | undefined {
	const range = pointHitRadius();
	return originCandidates().reduce<OriginCandidate | undefined>((nearest, candidate) => {
		const {point, part} = candidate;
		if (!inside(point, canvas) || distance(at, point) > range) return nearest;
		return !nearest || distance(at, point) < distance(at, nearest.point)
			|| (part === "center" && nearest.part !== "center" && same(point, nearest.point)) ? candidate : nearest;
	}, undefined);
}

function pickEndpoint(at: Point, range = pointHitRadius(), exclude?: Point): Point | undefined {
	return endpoints().reduce<Point | undefined>((nearest, point) =>
		(!exclude || !same(point, exclude)) && inside(point, canvas) && distance(point, at) <= range
			&& (!nearest || distance(point, at) < distance(nearest, at))
			? point : nearest, undefined);
}

function strokeAtEndpoint(point: Point): Stroke | undefined {
	const active = selectedStroke();
	return active && joins(active, point) ? active : strokes.find(stroke => joins(stroke, point));
}

function curveControls(stroke: Stroke, shape: Shape, tangency: ReturnType<typeof tangentResolver>): Exclude<DragTarget, {kind: "endpoint"}>[] {
	if (stroke.kind === "bezier" && shape.kind === "bezier") {
		return ends.map(end => ({kind: "handle", original: shape[handleKeys[end]], stroke: stroke.id, end,
			axis: tangency.constraint(stroke, end)?.axis}));
	}
	if (stroke.kind === "arc" && !tangency.constraint(stroke, "a")) {
		return [{kind: "center", original: stroke.center, stroke: stroke.id, axis: bisector(stroke.a, stroke.b)}];
	}
	return [];
}

function pickDragTarget(at: Point): DragTarget | undefined {
	const endpoint = pickEndpoint(at);
	const connected = endpoint && strokeAtEndpoint(endpoint);
	let target: DragTarget | undefined = endpoint && connected
		? {kind: "endpoint", original: endpoint, stroke: connected.id} : undefined;
	const active = selectedStroke();
	if (active && !draft.length) {
		const tangency = tangentResolver(strokes);
		for (const control of curveControls(active, tangency.shape(active), tangency)) {
			const point = control.original;
			if (!inside(point, canvas) || distance(at, point) > pointHitRadius()
				|| (target && !same(point, target.original) && distance(at, point) >= distance(at, target.original))) continue;
			target = control;
		}
	}
	return target;
}

function aim(at: Point): Point | undefined {
	if (picking) {
		return picking.kind === "origin" ? pickSnapOrigin(at)?.point : pickEndpoint(at) ?? clamp(at, canvas);
	}
	if (tool === "select") return undefined;
	const markerHit = snap.mode === "grid" ? undefined : 1.3;
	const existing = draft.length < 2 && connectEndpoint ? pickEndpoint(at, markerHit) : undefined;
	const options = {range: pointHitRadius()};
	if (tool === "arc" && draft.length === 2) {
		return snapArcCenter(at, snap, canvas, bisector(draft[0], draft[1]), options)?.point;
	}
	return existing ?? snapPoint(at, snap, canvas, options)?.point;
}

function makeShape(kind: Kind, points: Point[]): Shape | undefined {
	const [a, b, third, fourth] = points;
	if (!a) return undefined;
	if (kind === "point") return {kind, a, b: a};
	if (!b || same(a, b)) return undefined;
	if (kind === "line") return {kind, a, b};
	if (!third) return undefined;
	if (kind === "arc") return {kind, a, b, center: third, clockwise};
	if (fourth) return {kind, a, b, c1: third, c2: fourth};
	return undefined;
}

function circle(point: Point, radius: number, css: string): string {
	return `<circle class="${css}" cx="${number(point.x)}" cy="${number(point.y)}" r="${radius}"/>`;
}

function segment(a: Point, b: Point, css: string): string {
	return `<path class="${css}" d="${path({kind: "line", a, b})}"/>`;
}

function setRect(id: string, x: number, y: number, width: number, height: number): void {
	const rect = get<SVGRectElement>(id);
	for (const [name, value] of Object.entries({x, y, width, height})) rect.setAttribute(name, number(value));
}

function resizeCanvas(): void {
	finishPointDrag(false);
	widthMultiplier = Number(widthSelect.value);
	canvas = canvasLayout(fontFit, widthMultiplier);
	const {left, right, width, strokeWidth, pointWidth} = canvas;
	const gutter = Math.max(6, pointWidth / 2 + 0.5);
	const frameWidth = width + 2 * gutter;
	const frameHeight = canvasHeight + 2 * gutter;
	board.setAttribute("viewBox", [left - gutter, -gutter, frameWidth, frameHeight].map(number).join(" "));
	boardFrame.style.setProperty("--board-ratio", number(frameWidth / frameHeight));
	board.style.setProperty("--canvas-stroke", number(strokeWidth));
	board.style.setProperty("--point-width", number(pointWidth));
	setRect("board-paper", left, 0, width, canvasHeight);
	setRect("board-clip-rect", left, 0, width, canvasHeight);
	setRect("ink-clip-rect", ...canvasLayout(fontFit, widthMultiplier, "large").inkBox);
	get("board-axes").setAttribute("d", `M ${middle.x} 0 V ${canvasHeight} M ${left} ${middle.y} H ${right}`);
	get("board-corners").setAttribute("d", [
		`M ${left} 5 V 0 H ${left + 5}`,
		`M ${right - 5} 0 H ${right} V 5`,
		`M ${right} ${canvasHeight - 5} V ${canvasHeight} H ${right - 5}`,
		`M ${left + 5} ${canvasHeight} H ${left} V ${canvasHeight - 5}`,
	].join(" "));
	keyboardPoint = clamp(keyboardPoint, canvas);
	pointer = undefined;
	drawingError = "";
	render();
}

function renderGrid(): void {
	const {mode, origin = middle} = snap;
	const {left, right} = canvas;
	board.dataset.snap = mode;
	let guides = "";
	let showOrigin = true;
	if (mode === "grid") {
		const {origin: gridOrigin, step, columns, centerOnGrid, blockSize} = gridLayout(snap, canvas);
		showOrigin = Boolean(snap.origin) || centerOnGrid;
		const blockClass = (index: number, thirdBlock: number) => {
			if (index % blockSize === 0) return "grid-block-line";
			if (snap.spacing === "12" && index % thirdBlock === 0) return "grid-third-line";
			return "grid-line";
		};
		const columnClass = (index: number) => {
			if (widthMultiplier !== 0.75) return blockClass(index, columns % 4 === 0 ? 4 : 6);
			if (snap.spacing === "12") return index % 3 === 0 ? "grid-third-line" : "grid-line";
			return index === 3 ? "grid-block-line" : "grid-line";
		};
		const gridLines = (anchor: number, min: number, max: number, lineClass: (index: number) => string,
			draw: (position: number, css: string) => string) => {
			const cells = Math.round((max - min) / step);
			return gridCoordinates(anchor, step, min, max).map(position => {
				const index = Math.round((position - anchor) / step);
				return draw(position, index > 0 && index < cells ? lineClass(index) : "grid-line");
			}).join("");
		};
		guides = gridLines(gridOrigin.x, left, right, columnClass,
			(x, css) => segment({x, y: 0}, {x, y: canvasHeight}, css))
			+ gridLines(gridOrigin.y, 0, canvasHeight, index => blockClass(index, 4),
				(y, css) => segment({x: left, y}, {x: right, y}, css));
	} else if (mode === "guides") {
		gridGuides.innerHTML = snap.guides.map((guide, index) => {
			const center = guide.origin ?? middle;
			const color = `guide-${index + 1}`;
			const guideMarkup = guide.kind === "line" ? axisGuide(angleGuide(guide), `snap-guide ${color}`)
				: circle(center, guide.radius, `snap-guide ${color}`);
			return guideMarkup + (!index || !same(center, snap.guides[0].origin ?? middle)
				? circle(center, 0.75, `origin-mark ${color}`) : "");
		}).join("");
		return;
	}
	gridGuides.innerHTML = mode === "off" ? "" : guides + (showOrigin ? circle(origin, 0.66, "origin-mark") : "");
}

function axisGuide(axis: Axis, css: string): string {
	const reach = canvas.width + canvasHeight;
	const center = project(middle, axis);
	return segment(add(center, scale(axis.direction, -reach)), add(center, scale(axis.direction, reach)), css);
}

function arcCenterGuide(axis: Axis): string {
	const midpoint = snap.mode === "off" ? "" : circle(axis.point, 0.95, "semicircle-mark");
	return axisGuide(axis, "bisector-guide") + midpoint;
}

function shapeGuides(shape: Shape, showMarkers = true): string {
	if (shape.kind === "arc") {
		return segment(shape.center, shape.a, "construction") + segment(shape.center, shape.b, "construction")
			+ (showMarkers ? circle(shape.center, 1.02, "handle") : "");
	}
	if (shape.kind === "bezier") {
		return segment(shape.a, shape.c1, "construction") + segment(shape.b, shape.c2, "construction")
			+ (showMarkers ? circle(shape.c1, 1.02, "handle") + circle(shape.c2, 1.02, "handle") : "");
	}
	return "";
}

function drawDragGuides(): void {
	const drag = pointDrag;
	if (!drag) {
		dragGuides.innerHTML = "";
		return;
	}
	const axis = drag.kind === "endpoint" ? undefined : drag.axis;
	const allowSnap = snap.mode === "guides" && (drag.kind !== "handle" || !axis || fixedCoordinate(axis));
	const targets = allowSnap ? guideDragTargets(snap, drag.original, canvas, axis) : [];
	const lines = targets.map(({point, reason}, index) => {
		const half = scale(reason, canvas.strokeWidth * 1.5);
		const a = subtract(point, half);
		const b = add(point, half);
		const active = drag.preview?.reason && same(point, drag.preview.point) && same(reason, drag.preview.reason);
		const fade = `symmaker-drag-fade-${index}`;
		return `<defs><linearGradient id="${fade}" class="snap-fade${active ? " active" : ""}" gradientUnits="userSpaceOnUse"
			x1="${number(a.x)}" y1="${number(a.y)}" x2="${number(b.x)}" y2="${number(b.y)}">
			<stop offset="0" stop-opacity="0"/><stop offset="0.25"/><stop offset="0.75"/><stop offset="1" stop-opacity="0"/>
			</linearGradient></defs><path class="snap-reason${active ? " active" : ""}" stroke="url(#${fade})" d="${path({kind: "line", a, b})}"/>`;
	}).join("");
	dragGuides.innerHTML = lines + circle(drag.original, 1.4, "drag-origin");
}

function drawDraft(): void {
	const dragPreview = pointDrag?.preview;
	const point = dragPreview?.point ?? (pointer && aim(pointer));
	const draftPoint = picking ? undefined : point;
	const [a, b, handle] = draft;
	const visible = displayedStrokes();
	const tangency = tangentResolver(visible);
	const active = visible.find(stroke => stroke.id === displayedSelection());
	const resolved = active && tangency.shape(active);
	const hitRadius = !picking && visible.length ? pointHitRadius() : 0;
	const pickingOrigin = picking?.kind === "origin";
	const controls = hitRadius && !draft.length && active && resolved ? curveControls(active, resolved, tangency) : [];
	const draftPoints = draftPoint ? [...draft, draftPoint] : draft;
	const shape = tool !== "select" && makeShape(tool, draftPoints);

	guides.innerHTML = !draft.length && resolved ? shapeGuides(resolved, !controls.length) : "";
	draftLayer.innerHTML = "";
	if (shape) {
		draftLayer.innerHTML = `<path class="trial${shape.kind === "point" ? " point-ink" : ""}" d="${path(shape)}"/>`;
		guides.innerHTML = shapeGuides(shape);
	} else if (a && draftPoint && !b) {
		draftLayer.innerHTML = segment(a, draftPoint, "construction");
	} else if (a && b && tool === "bezier") {
		const control = handle ?? draftPoint;
		draftLayer.innerHTML = segment(a, b, "construction") + (control
			? segment(a, control, "construction") + circle(control, 1.02, "handle") : "");
	}
	if (a && b && tool === "arc") {
		guides.insertAdjacentHTML("beforeend", arcCenterGuide(bisector(a, b)));
	}

	pointsLayer.innerHTML = endpoints(visible).filter(endpoint => inside(endpoint, canvas)).map(endpoint => {
		const showMarker = (tool === "select" && !picking) || pickingOrigin
			|| visible.some(stroke => stroke.kind !== "point" && joins(stroke, endpoint));
		return (hitRadius ? circle(endpoint, hitRadius, "point-hit") : "")
			+ (showMarker ? circle(endpoint, 1.12, active && joins(active, endpoint) ? "endpoint highlight" : "endpoint") : "");
	}).join("")
		+ draft.slice(0, 2).filter(endpoint => inside(endpoint, canvas))
			.map(endpoint => circle(endpoint, 1.18, "endpoint highlight")).join("");
	if (pickingOrigin) {
		const centers = originCandidates().filter(candidate => candidate.part === "center" && inside(candidate.point, canvas));
		pointsLayer.insertAdjacentHTML("beforeend", centers.map(({point}) => circle(point, 1.32, "origin-center-candidate")).join(""));
	}
	for (const control of controls) {
		if (control.axis && tool === "select") {
			guides.insertAdjacentHTML("beforeend", control.kind === "center" ? arcCenterGuide(control.axis)
				: axisGuide(control.axis, "tangent-guide"));
		}
		const {x, y} = control.original;
		if (!inside(control.original, canvas)) continue;
		const marker = control.kind === "center" ? circle(control.original, 1.2, "handle arc-center")
			: `<rect class="handle" x="${number(x - 1.1)}" y="${number(y - 1.1)}" width="2.2" height="2.2"/>`;
		pointsLayer.insertAdjacentHTML("beforeend", circle(control.original, hitRadius, "point-hit") + marker);
	}
	if (tool === "select" && active?.kind === "arc") {
		const match = tangency.constraint(active, "a");
		if (match) guides.insertAdjacentHTML("beforeend", axisGuide(match.axis, "tangent-guide"));
	}
	drawDragGuides();
	cursor.innerHTML = point ? circle(point, 1.78, "aim") + circle(point, 0.48, "aim-center") : "";
	coordinates.value = point ? `x ${(point.x - canvas.left).toFixed(1)}   y ${point.y.toFixed(1)}` : "x —   y —";
}

function originValue(candidate: OriginReference): string {
	return `${candidate.stroke}:${candidate.part}`;
}

function setSnapOrigin(key: OriginChoice, candidate?: OriginCandidate): void {
	if (key === "both") {
		for (const index of guideIndexes) setSnapOrigin(index, candidate);
		return;
	}
	snapAnchors[key] = candidate;
	if (key === "grid") snap.origin = candidate?.point;
	else snap.guides[key].origin = candidate?.point;
}

function updateSnapAnchor(key: OriginKey, candidates: OriginCandidate[]): void {
	const anchor = snapAnchors[key];
	if (!anchor) return;
	let updated = candidates.find(candidate => originValue(candidate) === originValue(anchor));
	if (!updated && anchor.part !== "center") {
		const stroke = strokes.find(stroke => stroke.id === anchor.stroke);
		const point = stroke?.[anchor.part] ?? anchor.point;
		updated = candidates.find(candidate => candidate.part !== "center" && same(candidate.point, point));
	}
	setSnapOrigin(key, updated);
}

function renderSnapControls(): void {
	const candidates = originCandidates();
	const options = candidates.map(candidate => {
		const {point, part, stroke} = candidate;
		const name = part === "center" ? `Arc ${stroke} center` : "Endpoint";
		return {label: `${name} (${+(point.x - canvas.left).toFixed(2)}, ${+point.y.toFixed(2)})`, value: originValue(candidate)};
	});
	const canPick = candidates.some(candidate => inside(candidate.point, canvas));
	for (const key of originKeys) updateSnapAnchor(key, candidates);
	const originOption = (key: OriginKey) => snapAnchors[key] ? originValue(snapAnchors[key]) : "center";
	for (const {key, select, button} of originControls) {
		select.replaceChildren(new Option("Image center", "center"), ...options.map(option => new Option(option.label, option.value)));
		if (key === "both" && originOption(0) !== originOption(1)) {
			const separate = new Option("Separate origins", "separate");
			separate.disabled = true;
			select.prepend(separate);
			select.value = "separate";
		} else select.value = originOption(key === "both" ? 0 : key);
		button.disabled = !canPick;
	}
	if (!canPick && picking?.kind === "origin") picking = undefined;
	for (const {pick, button} of pickControls) {
		button.setAttribute("aria-pressed", String(picking === pick));
	}
	get("snap-options").toggleAttribute("hidden", snap.mode === "off");
	get("grid-origin-options").toggleAttribute("hidden", snap.mode !== "grid");
	gridOptions.hidden = snap.mode !== "grid";
	guideOptions.hidden = snap.mode !== "guides";
	for (const control of guideControls) {
		const {guide, type, radius, angleFields, radiusFields} = control;
		type.value = guide.kind;
		angleFields.hidden = guide.kind !== "line";
		radiusFields.hidden = guide.kind !== "circle";
		const center = guide.origin ?? middle;
		const reachX = Math.max(maxCanvasWidth, Math.abs(center.x - canvas.left), Math.abs(center.x - canvas.right));
		const reachY = Math.max(canvasHeight, Math.abs(center.y), Math.abs(center.y - canvasHeight));
		radius.max = String(Math.ceil(Math.max(guide.radius, Math.hypot(reachX, reachY))));
	}
}

function tangentSelect(label: string, end: End | "arc"): HTMLSelectElement {
	const field = document.createElement("div");
	field.className = "field";
	const select = document.createElement("select");
	select.id = `tangent-${end}`;
	select.dataset.end = end;
	select.add(new Option("Free", ""));
	const caption = document.createElement("label");
	caption.htmlFor = select.id;
	caption.textContent = label;
	field.append(caption, select);
	tangents.append(field);
	return select;
}

function renderStrokeControls(): void {
	const stroke = selectedStroke();
	get("stroke-settings").toggleAttribute("hidden", !strokes.length);
	strokeSelect.replaceChildren(new Option("Select a stroke", ""), ...strokes.map(item =>
		new Option(`${names[item.kind]} ${item.id}`, String(item.id))));
	strokeSelect.value = stroke ? String(stroke.id) : "";
	remove.disabled = !stroke;
	get("arc-sweep-field").toggleAttribute("hidden", stroke?.kind !== "arc");
	tangents.replaceChildren();
	const hasTangents = stroke?.kind === "bezier" || stroke?.kind === "arc";
	tangents.hidden = !hasTangents;

	if (!hasTangents) return;
	const arcSelect = stroke.kind === "arc" ? tangentSelect("Tangent", "arc") : undefined;
	if (stroke.kind === "arc") arcSweep.value = stroke.clockwise ? "clockwise" : "counterclockwise";
	let hasCandidate = false;
	for (const end of ends) {
		const endpoint = end === "a" ? "Start" : "End";
		const select = arcSelect ?? tangentSelect(`${endpoint} tangent`, end);
		for (const target of strokes) {
			if (target.id === stroke.id || target.kind === "point" || !joins(target, stroke[end])) continue;
			const issue = tangentResolver(replaceStroke(withTangent(stroke, end, target.id))).issue();
			const prefix = arcSelect ? `${endpoint} · ` : "";
			const reason = issue === "cycle" ? " (tangent loop)" : issue === "parallel" ? " (parallel chord)" : "";
			const option = new Option(`${prefix}${names[target.kind]} ${target.id}${reason}`,
				arcSelect ? `${end}:${target.id}` : String(target.id), false, tangentReference(stroke, end) === target.id);
			option.disabled = Boolean(issue);
			select.add(option);
			hasCandidate = true;
		}
		select.disabled = select.options.length === 1;
	}
	if (!hasCandidate) {
		const tip = document.createElement("p");
		tip.className = "small";
		tip.textContent = "Connect a line, Bézier curve, or arc to an endpoint to match its tangent.";
		tangents.append(tip);
	}
}

function renderExportSelection(): void {
	const size = exportSize.value as TextSize;
	const markup = exportsBySize[size];
	if (source.value !== markup) exportStatus.hidden = true;
	source.value = markup;
	get("copy-label").textContent = `Copy ${size} SVG`;
	get("download-label").textContent = `Download ${size} SVG`;
	copy.disabled = download.disabled = sourceDetails.hidden = !markup;
	sendToFontMaker.disabled = !markup || sendingToFontMaker;
}

function renderArtwork(): void {
	const visible = displayedStrokes();
	const tangency = tangentResolver(visible);
	const active = displayedSelection();
	const paths = visible.map(stroke => ({id: stroke.id, kind: stroke.kind, d: path(tangency.shape(stroke))}));
	artwork.innerHTML = paths.map(({id, kind, d}) => {
		const pointClass = kind === "point" ? " point-ink" : "";
		return `<path class="ink${id === active ? " selected" : ""}${pointClass}" d="${d}"/>`
			+ `<path class="hit${pointClass}" data-id="${id}" d="${d}"/>`;
	}).join("");

	for (const size of ["large", "small"] as const) {
		const markup = paths.length ? svgMarkup(paths, fontFit, widthMultiplier, size) : "";
		exportsBySize[size] = markup;
		previews[size].innerHTML = markup;
	}
	const bounds = artwork.getBBox();
	const tolerance = 0.001;
	get<HTMLParagraphElement>("canvas-crop").hidden = !paths.length || (
		bounds.x >= canvas.left - tolerance && bounds.x + bounds.width <= canvas.right + tolerance
		&& bounds.y >= -tolerance && bounds.y + bounds.height <= canvasHeight + tolerance);
	const width = `${number(canvas.advance / 1000)}em`;
	const alignment = `-${number(fontFit.descent / 1000)}em`;
	const previewInset = [canvas.inkTop, canvas.inkLeft, 1000 - canvas.inkTop - canvas.inkHeight]
		.map(inset => `${number(inset / 1000)}em`).join(" ");
	specimen.style.setProperty("--preview-width", width);
	specimen.style.setProperty("--preview-alignment", alignment);
	specimen.style.setProperty("--preview-ink-inset", previewInset);
	get("image-align").textContent = alignment;
	get("image-width").textContent = width;
	renderExportSelection();
}

function renderBoard(): void {
	for (const button of toolButtons) button.setAttribute("aria-pressed", String(button.dataset.tool === tool));
	board.dataset.selecting = String(tool === "select" && !picking);
	board.dataset.dragging = String(Boolean(pointDrag?.active));
	cancel.hidden = !draft.length && !picking;
	example.hidden = Boolean(strokes.length || draft.length);
	draftSweep.hidden = tool !== "arc" || !draft.length;
	draftSweep.textContent = clockwise ? "↻ Clockwise" : "↺ Counterclockwise";
	draftSweep.setAttribute("aria-label", `Arc direction is ${clockwise ? "clockwise" : "counterclockwise"}. Reverse direction`);
	undo.disabled = !history.length && !draft.length;
	redo.disabled = !future.length || Boolean(draft.length);

	const pickHints = {
		radius: "Pick a point on the circle.",
		toward: "Pick a point for the line to pass through.", perpendicular: "Pick a point to set the perpendicular direction.",
	};
	const message = drawingError || (picking ? (picking.kind === "origin" ? "Pick an endpoint or arc center." : pickHints[picking.kind])
		: pointDrag?.active ? "Escape cancels the drag."
		: tool === "select" ? "Select a stroke to drag its endpoints, Bézier handles, or free arc center."
			: placeHints[tool][draft.length]);
	if (hint.textContent !== message) hint.textContent = message;
	drawDraft();
}

function render(): void {
	renderSnapControls();
	renderGrid();
	renderStrokeControls();
	renderArtwork();
	renderBoard();
}

function clearDraft(): void {
	draft = [];
	picking = undefined;
	drawingError = "";
}

function currentProject(): SymmakerProject {
	function origin(key: OriginKey): OriginReference | undefined {
		const anchor = snapAnchors[key];
		return anchor && {stroke: anchor.stroke, part: anchor.part};
	}
	function guide(index: GuideIndex): ProjectGuide {
		const {kind, radius, angle} = snap.guides[index];
		return {kind, radius, angle, origin: origin(index)};
	}
	return {width: widthMultiplier, exportSize: exportSize.value as TextSize, clockwise, selected, nextId, tool, strokes, draft,
		snap: {mode: snap.mode, spacing: snap.spacing, origin: origin("grid"), guides: [guide(0), guide(1)]}};
}

function restoreProject(project: SymmakerProject): void {
	finishPointDrag(false);
	clearDraft();
	history.length = future.length = 0;
	strokes = project.strokes;
	draft = project.draft;
	nextId = project.nextId;
	selected = project.selected;
	clockwise = project.clockwise;
	tool = project.tool;
	widthSelect.value = String(project.width);
	exportSize.value = project.exportSize;
	exportStatus.hidden = true;
	keyboardPoint = middle;
	snap.mode = project.snap.mode;
	snap.spacing = project.snap.spacing;
	snapSelect.value = snap.mode;
	gridOptions.querySelector<HTMLInputElement>(`input[value="${snap.spacing}"]`)!.checked = true;
	const candidates = originCandidates();
	const findOrigin = (origin?: OriginReference) => origin && candidates.find(candidate => originValue(candidate) === originValue(origin));
	setSnapOrigin("grid", findOrigin(project.snap.origin));
	for (const {index, guide, radius, angle} of guideControls) {
		const saved = project.snap.guides[index];
		guide.kind = saved.kind;
		guide.radius = saved.radius;
		guide.angle = saved.angle;
		radius.value = number(saved.radius);
		angle.value = number(saved.angle);
		setSnapOrigin(index, findOrigin(saved.origin));
	}
	resizeCanvas();
}

function commit(next: Stroke[], selection = selected): void {
	finishPointDrag(false);
	history.push(strokes);
	strokes = next;
	future.length = 0;
	selected = selection;
	drawingError = "";
	render();
}

function stepHistory(back: boolean): void {
	finishPointDrag(false);
	if (back && draft.length) {
		draft.pop();
		drawingError = "";
		renderBoard();
		return;
	}
	const current = back ? history : future;
	const other = back ? future : history;
	const previous = current.pop();
	if (!previous) return;
	other.push(strokes);
	strokes = previous;
	if (!selectedStroke()) selected = strokes.at(-1)?.id;
	clearDraft();
	render();
}

function activateTool(next: typeof tool): void {
	finishPointDrag(false);
	if (tool !== next || picking) clearDraft();
	tool = next;
	renderSnapControls();
	renderBoard();
}

function replaceStroke(stroke: Stroke): Stroke[] {
	return strokes.map(item => item.id === stroke.id ? stroke : item);
}

function deleteSelected(): void {
	const stroke = selectedStroke();
	if (!stroke) return;
	clearDraft();
	tool = "select";
	let next = strokes.filter(item => item.id !== stroke.id);
	if (tangentResolver(next).issue()) {
		// Keep the last tangent of any directly affected curve if another curve still depends on it.
		const tangency = tangentResolver(strokes);
		next = next.map(item => ends.some(end => tangentReference(item, end) === stroke.id) ? tangency.shape(item) : item);
	}
	selected = next.at(-1)?.id;
	commit(next);
}

function placeGuidePoint(at: Point, picker: Picker): void {
	if (picker.kind === "origin") {
		const candidate = pickSnapOrigin(at);
		if (candidate) setSnapOrigin(picker.key, candidate);
		else drawingError = "Choose an endpoint or arc center to set the origin.";
	} else {
		const point = pickEndpoint(at) ?? clamp(at, canvas);
		const {guide, radius, angle} = guideControls[picker.index];
		const origin = guide.origin ?? middle;
		if (picker.kind === "radius") {
			guide.radius = distance(origin, point);
			radius.value = number(guide.radius);
		} else {
			if (same(point, origin)) drawingError = "Pick a point away from the line origin to set the angle.";
			else {
				const degrees = Math.atan2(origin.y - point.y, point.x - origin.x) * 180 / Math.PI;
				guide.angle = ((degrees + (picker.kind === "perpendicular" ? 90 : 0)) % 180 + 180) % 180;
				angle.value = number(guide.angle);
			}
		}
	}
	if (!drawingError) {
		picking = undefined;
		renderSnapControls();
	}
	renderGrid();
	renderBoard();
}

function place(at: Point): void {
	drawingError = "";
	if (picking) return placeGuidePoint(at, picking);
	if (tool === "select") return;
	const point = aim(at);
	if (!point) drawingError = tool === "arc" && draft.length === 2
		? "This snap guide misses the bisector. Choose another guide or turn snapping off."
		: "This snap guide falls outside the canvas.";
	else if (draft.length === 1 && same(point, draft[0])) drawingError = "Place the end point away from the start.";
	else if (tool === "bezier" && draft.length >= 2 && same(point, draft[draft.length - 2])) {
		drawingError = "Place the handle away from its endpoint.";
	} else {
		draft.push(point);
		const stroke = makeShape(tool, draft);
		if (stroke) {
			const id = nextId++;
			clearDraft();
			commit([...strokes, {...stroke, id}], id);
			return;
		}
	}
	renderBoard();
}

function fromClient(event: MouseEvent): Point {
	return new DOMPoint(event.clientX, event.clientY).matrixTransform(board.getScreenCTM()!.inverse());
}

function moveDragTarget(drag: DragTarget, snapped: SnapResult): DragPreview | {error: string} {
	const {point} = snapped;
	if (same(point, drag.original)) return {...snapped, strokes};
	if (drag.kind === "endpoint") return {...snapped, ...moveEndpoint(strokes, drag.original, point)};

	const stroke = strokes.find(item => item.id === drag.stroke);
	let moved: Stroke;
	if (drag.kind === "center" && stroke?.kind === "arc") moved = {...stroke, center: point};
	else if (drag.kind === "handle" && stroke?.kind === "bezier") {
		if (same(point, stroke[drag.end])) return {error: "Keep the handle away from its endpoint."};
		moved = {...stroke, [handleKeys[drag.end]]: point};
	} else return {error: "The stroke is no longer available."};
	const next = replaceStroke(moved);
	const issue = tangentResolver(next).issue();
	return issue ? {error: tangentErrors[issue]} : {...snapped, strokes: next};
}

function previewPointDrag(event: PointerEvent, drag: PointDrag): void {
	if (!drag.active && distance(drag.press, {x: event.clientX, y: event.clientY}) < 3) return;
	if (tool !== "select") {
		clearDraft();
		tool = "select";
	}
	drag.active = true;
	const at = add(fromClient(event), drag.offset);
	const hitRadius = snap.mode === "grid" ? undefined : 1.3;
	const existing = drag.kind === "endpoint" && !event.altKey ? pickEndpoint(at, hitRadius, drag.original) : undefined;
	let next = existing && moveDragTarget(drag, {point: existing});
	if (!next || "error" in next) {
		const options = {range: pointHitRadius(), original: drag.original};
		const snapped = drag.kind === "center" ? snapArcCenter(at, snap, canvas, drag.axis, options)
			: drag.kind === "handle" && drag.axis ? snapTangentHandle(at, snap, canvas, drag.axis, options)
			: snapPoint(at, snap, canvas, options);
		if (snapped) next = moveDragTarget(drag, snapped);
	}
	if (next && !("error" in next)) {
		drag.preview = next;
		drawingError = "";
	} else {
		// Keep the last valid preview when the pointer reaches a position that would break the stroke.
		drawingError = next?.error ?? "This snap guide falls outside the canvas.";
	}
	renderArtwork();
	renderBoard();
}

function finishPointDrag(apply: boolean): boolean {
	const drag = pointDrag;
	if (!drag) return false;
	pointDrag = undefined;
	suppressBoardClick = drag.active || !apply;
	if (board.hasPointerCapture(drag.pointerId)) board.releasePointerCapture(drag.pointerId);
	if (!apply) drawingError = "";
	if (apply && drag.preview && !same(drag.preview.point, drag.original)) commit(drag.preview.strokes, drag.stroke);
	else if (drag.active) {
		renderArtwork();
		renderBoard();
	} else drawDragGuides();
	return true;
}

board.addEventListener("pointerdown", event => {
	if (!event.isPrimary || event.button !== 0 || pointDrag) return;
	suppressBoardClick = false;
	if (picking) return;

	const pointer = fromClient(event);
	const target = pickDragTarget(pointer);
	if (!target) return;
	pointDrag = {
		...target,
		pointerId: event.pointerId,
		press: {x: event.clientX, y: event.clientY},
		offset: subtract(target.original, pointer),
		active: false,
	};
	drawingError = "";
	board.setPointerCapture(event.pointerId);
	drawDragGuides();
});
board.addEventListener("pointermove", event => {
	if (pointDrag) {
		if (event.pointerId === pointDrag.pointerId) previewPointDrag(event, pointDrag);
		return;
	}
	pointer = fromClient(event);
	connectEndpoint = !event.altKey;
	drawDraft();
});
board.addEventListener("pointerup", event => {
	if (event.pointerId !== pointDrag?.pointerId) return;
	previewPointDrag(event, pointDrag);
	finishPointDrag(true);
});
for (const eventName of ["pointercancel", "lostpointercapture"] as const) {
	board.addEventListener(eventName, event => {
		if (event.pointerId === pointDrag?.pointerId) finishPointDrag(false);
	});
}
board.addEventListener("pointerleave", () => {
	pointer = undefined;
	drawDraft();
});
board.addEventListener("click", event => {
	if (suppressBoardClick) return;
	pointer = fromClient(event);
	connectEndpoint = !event.altKey;
	if (tool === "select" && !picking) {
		const point = pickDragTarget(pointer);
		const target = (event.target as Element).closest<SVGPathElement>("[data-id]");
		selected = point ? point.stroke : target ? Number(target.dataset.id) : undefined;
		drawingError = "";
		render();
	} else {
		place(pointer);
	}
});
board.addEventListener("keydown", event => {
	const moves: Record<string, Point> = {
		ArrowLeft: {x: -1, y: 0}, ArrowRight: {x: 1, y: 0},
		ArrowUp: {x: 0, y: -1}, ArrowDown: {x: 0, y: 1},
	};
	const move = moves[event.key];
	if (move) {
		event.preventDefault();
		const step = snap.mode === "grid" ? gridLayout(snap, canvas).step : 1;
		const increment = event.shiftKey ? 5 : step;
		keyboardPoint = clamp(add(keyboardPoint, scale(move, increment)), canvas);
		connectEndpoint = !event.altKey;
		pointer = keyboardPoint;
		drawDraft();
	} else if (event.key === "Enter" && !event.repeat) {
		event.preventDefault();
		connectEndpoint = !event.altKey;
		pointer = keyboardPoint;
		place(keyboardPoint);
	}
});

for (const button of toolButtons) button.addEventListener("click", () => activateTool(button.dataset.tool as typeof tool));
undo.addEventListener("click", () => stepHistory(true));
redo.addEventListener("click", () => stepHistory(false));
cancel.addEventListener("click", () => {
	if (picking) {
		picking = undefined;
		drawingError = "";
	} else clearDraft();
	renderSnapControls();
	renderBoard();
});
draftSweep.addEventListener("click", () => {
	clockwise = !clockwise;
	renderBoard();
});
remove.addEventListener("click", deleteSelected);
widthSelect.addEventListener("change", resizeCanvas);

saveProjectButton.addEventListener("click", () => {
	downloadProject("symmaker", currentProject());
	projectStatus.textContent = "Project saved.";
});

openProjectButton.addEventListener("click", () => projectFile.click());
projectFile.addEventListener("change", async () => {
	const file = projectFile.files?.[0];
	projectFile.value = "";
	if (!file || openProjectButton.disabled) return;
	openProjectButton.disabled = saveProjectButton.disabled = true;
	try {
		const project = await readSymmakerProject(file);
		if ((strokes.length || draft.length || history.length || future.length)
			&& !window.confirm("Replace the current Symmaker drawing with this project?")) {
			projectStatus.textContent = "Drawing kept.";
			return;
		}
		restoreProject(project);
		projectStatus.textContent = "Project opened.";
	} catch (error) {
		projectStatus.textContent = error instanceof Error ? error.message : "Could not open the project.";
	} finally {
		openProjectButton.disabled = saveProjectButton.disabled = false;
	}
});

function updateSnap(): void {
	drawingError = "";
	renderGrid();
	renderBoard();
}

snapSelect.addEventListener("change", () => {
	snap.mode = snapSelect.value as Snap["mode"];
	picking = undefined;
	renderSnapControls();
	updateSnap();
});
for (const {key, select} of originControls) {
	select.addEventListener("change", () => {
		picking = undefined;
		setSnapOrigin(key, originCandidates().find(candidate => originValue(candidate) === select.value));
		renderSnapControls();
		updateSnap();
	});
}
for (const {pick, button} of pickControls) {
	button.addEventListener("click", () => {
		picking = picking === pick ? undefined : pick;
		drawingError = "";
		if (picking) board.focus();
		renderSnapControls();
		renderBoard();
	});
}
gridOptions.addEventListener("change", event => {
	snap.spacing = (event.target as HTMLInputElement).value as GridSpacing;
	updateSnap();
});
for (const control of guideControls) {
	const {guide, type} = control;
	type.addEventListener("change", () => {
		guide.kind = type.value as SnapGuide["kind"];
		picking = undefined;
		renderSnapControls();
		updateSnap();
	});
	for (const field of ["radius", "angle"] as const) {
		const input = control[field];
		input.addEventListener("input", () => {
			if (!input.validity.valid || !Number.isFinite(input.valueAsNumber)) return;
			guide[field] = input.valueAsNumber;
			updateSnap();
		});
		input.addEventListener("blur", () => { input.value = number(guide[field]); });
	}
}
strokeSelect.addEventListener("change", () => {
	clearDraft();
	selected = strokeSelect.value ? Number(strokeSelect.value) : undefined;
	tool = "select";
	render();
});
arcSweep.addEventListener("change", () => {
	const stroke = selectedStroke();
	if (stroke?.kind === "arc") commit(replaceStroke({...stroke, clockwise: arcSweep.value === "clockwise"}));
});
tangents.addEventListener("change", event => {
	const select = event.target as HTMLSelectElement;
	const stroke = selectedStroke();
	if (stroke?.kind !== "bezier" && stroke?.kind !== "arc") return;
	const [end, value] = stroke.kind === "arc" && select.value ? select.value.split(":")
		: [stroke.kind === "arc" ? stroke.tangent?.end ?? "a" : select.dataset.end, select.value];
	if (end !== "a" && end !== "b") return;
	const reference = value ? Number(value) : undefined;
	let next = replaceStroke(withTangent(stroke, end, reference));
	let issue = tangentResolver(next).issue();
	if (issue && reference === undefined) {
		const resolved = tangentResolver(strokes).shape(stroke);
		if (resolved.kind === "arc" || resolved.kind === "bezier") {
			next = replaceStroke(withTangent(resolved, end));
			issue = tangentResolver(next).issue();
		}
	}
	if (issue) {
		drawingError = tangentErrors[issue];
		renderStrokeControls();
		renderBoard();
	} else commit(next);
	get<HTMLSelectElement>(select.id).focus();
});
example.addEventListener("click", () => {
	const line = nextId++;
	const bezier = nextId++;
	const arc = nextId++;
	clearDraft();
	tool = "select";
	const factor = Math.min(1, canvas.width / 60);
	const point = (x: number, y: number) => ({
		x: middle.x + (x - middle.x) * factor, y: middle.y + (y - middle.y) * factor,
	});
	commit([
		{id: line, kind: "line", a: point(25, 75), b: point(25, 43)},
		{id: bezier, kind: "bezier", a: point(25, 43), b: point(62, 27),
			c1: point(25, 21), c2: point(49, 27), tangents: {a: line}},
		{id: arc, kind: "arc", a: point(70, 42), b: point(52, 78), center: point(46, 52.5), clockwise: true},
	], bezier);
});

document.addEventListener("keydown", event => {
	const field = event.target instanceof Element ? event.target.closest("input, select, textarea, [contenteditable]") : null;
	const key = event.key.toLowerCase();
	if ((key === "backspace" || key === "delete") && (!field || field.tagName === "SELECT")
		&& !event.metaKey && !event.ctrlKey && !event.altKey) {
		event.preventDefault();
		if (key === "delete" || !event.repeat) deleteSelected();
		return;
	}
	if (field) return;
	if (key === "escape" && finishPointDrag(false)) {
		event.preventDefault();
		return;
	}
	if ((event.metaKey || event.ctrlKey) && !event.altKey && (key === "z" || key === "y")) {
		event.preventDefault();
		stepHistory(key === "z" && !event.shiftKey);
	} else if (!event.metaKey && !event.ctrlKey && !event.altKey) {
		const shortcuts = new Map<string, typeof tool>([
			["v", "select"], ["p", "point"], ["l", "line"], ["b", "bezier"], ["a", "arc"],
		]);
		const next = shortcuts.get(key);
		if (next) activateTool(next);
		if (key === "escape") cancel.click();
	}
});

exportSize.addEventListener("change", () => {
	exportStatus.hidden = true;
	renderExportSelection();
});

download.addEventListener("click", () => {
	const svg = new Blob([source.value + "\n"], {type: "image/svg+xml;charset=utf-8"});
	const url = URL.createObjectURL(svg);
	const link = document.createElement("a");
	link.href = url;
	link.download = `symbol-${exportSize.value}.svg`;
	link.click();
	window.setTimeout(() => URL.revokeObjectURL(url), 1000);
});
copy.addEventListener("click", async () => {
	try {
		await navigator.clipboard.writeText(source.value);
		exportStatus.textContent = "SVG copied.";
	} catch {
		sourceDetails.open = true;
		source.focus();
		source.select();
		exportStatus.textContent = "SVG source selected. Press Ctrl+C or ⌘C to copy.";
	}
	exportStatus.hidden = false;
});

sendToFontMaker.addEventListener("click", async () => {
	if (sendingToFontMaker || !source.value) return;
	const size = exportSize.value;
	const svg = source.value;
	sendingToFontMaker = true;
	sendToFontMaker.disabled = true;
	try {
		const artwork = await readArtwork(`Symmaker (${size}).svg`, svg);
		const [glyph] = await addGlyphs([artwork]);
		exportStatus.textContent = `Added as ${tokenFor(glyph.slot)} in Font Maker.`;
	} catch (error) {
		exportStatus.textContent = error instanceof Error ? error.message : "Could not add the symbol to Font Maker.";
	} finally {
		sendingToFontMaker = false;
		sendToFontMaker.disabled = !source.value;
		exportStatus.hidden = false;
	}
});

resizeCanvas();
