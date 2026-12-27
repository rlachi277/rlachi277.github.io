import {
	add, angleGuide, arcTangentLine, bezierTangentLine, bisector, canvasHeight, canvasLayout, clamp, distance, fixedCoordinate,
	gridCoordinates, gridLayout, inside, joins, middle, moveEndpoint, number, path, polarDragTargets, resolveShape, same, scale,
	snapPoint, snapTangentHandle, subtract, svgMarkup, tangentAxis,
	tangentCenter, type Axis, type End, type FontFit, type GridSpacing, type Kind, type Point, type Shape, type Snap, type SnapResult,
	type StraightStroke, type Stroke, type TextSize,
} from "./geometry.js";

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
const originSelect = get<HTMLSelectElement>("origin");
const radiusInput = get<HTMLInputElement>("snap-radius");
const angleInput = get<HTMLInputElement>("snap-angle");
const pickButtons = {
	origin: get<HTMLButtonElement>("pick-origin"), radius: get<HTMLButtonElement>("pick-radius"),
	toward: get<HTMLButtonElement>("pick-toward"), perpendicular: get<HTMLButtonElement>("pick-perpendicular"),
};
const strokeSelect = get<HTMLSelectElement>("stroke-select");
const arcSweep = get<HTMLSelectElement>("arc-sweep");
const tangents = get<HTMLDivElement>("tangents");
const remove = get<HTMLButtonElement>("remove");
const undo = get<HTMLButtonElement>("undo");
const redo = get<HTMLButtonElement>("redo");
const download = get<HTMLButtonElement>("download");
const copy = get<HTMLButtonElement>("copy");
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

const names: Record<Kind, string> = {point: "Point", line: "Line", bezier: "Bézier", arc: "Arc"};
const placeHints: Record<Kind, string[]> = {
	point: ["Place a point."],
	line: ["Place the start point.", "Place the end point."],
	bezier: ["Place the start point.", "Place the end point.", "Place the start handle.", "Place the end handle."],
	arc: ["Place the start point.", "Place the end point.", "Place the center on the dashed bisector."],
};
const snap: Snap = {
	mode: "grid", spacing: gridOptions.querySelector<HTMLInputElement>("input:checked")!.value as GridSpacing,
	radius: Number(radiusInput.value), angle: Number(angleInput.value),
};
// Metrics in thousandths of an em from representative Pretendard GOV Regular Hangul syllables.
const fontFit: FontFit = {advance: 864, sideBearing: 27, top: 104, bottom: 970, stroke: 76, descent: 110};
const maxCanvasWidth = canvasLayout(fontFit, 2).width;
radiusInput.max = String(Math.ceil(Math.hypot(maxCanvasWidth, canvasHeight)));
const history: Stroke[][] = [];
const future: Stroke[][] = [];
const coarsePointer = window.matchMedia("(pointer: coarse)");
const ends = ["a", "b"] as const;
const handleKeys = {a: "c1", b: "c2"} as const;

type DragTarget = {
	original: Point;
	stroke: number;
} & ({kind: "endpoint"} | {kind: "handle"; end: End; axis?: Axis} | {kind: "center"; axis: Axis});

type PointDrag = DragTarget & {
	pointerId: number;
	press: Point;
	offset: Point;
	active: boolean;
	preview?: SnapResult & {strokes: Stroke[]};
};

let strokes: Stroke[] = [];
let draft: Point[] = [];
let tool: Kind | "select" = "line";
let selected: number | undefined;
let nextId = 1;
let clockwise = false;
let picking: keyof typeof pickButtons | undefined;
let pointer: Point | undefined;
let connectEndpoint = true;
let keyboardPoint = middle;
let drawingError = "";
let widthMultiplier = Number(widthSelect.value);
let canvas = canvasLayout(fontFit, widthMultiplier);
let snapAnchor: {stroke: number; end: End} | undefined;
let pointDrag: PointDrag | undefined;
let suppressBoardClick = false;

function lines(items = strokes): StraightStroke[] {
	return items.filter((stroke): stroke is StraightStroke => stroke.kind === "line");
}

function selectedStroke(): Stroke | undefined {
	return strokes.find(stroke => stroke.id === selected);
}

function displayedStrokes(): Stroke[] {
	return pointDrag?.preview?.strokes ?? strokes;
}

function displayedSelection(): number | undefined {
	return pointDrag?.active ? pointDrag.stroke : selected;
}

function endpoints(items = strokes): Point[] {
	const points: Point[] = [];
	for (const stroke of items) {
		for (const point of [stroke.a, stroke.b]) {
			if (!points.some(other => same(point, other))) points.push(point);
		}
	}
	return points;
}

function pointHitRadius(): number {
	return (coarsePointer.matches ? 15 : 10) / board.getScreenCTM()!.a;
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

function curveControls(stroke: Stroke, shape: Shape, straights: StraightStroke[]): Exclude<DragTarget, {kind: "endpoint"}>[] {
	if (stroke.kind === "bezier" && shape.kind === "bezier") {
		return ends.map(end => {
			const line = bezierTangentLine(stroke, end, straights);
			return {kind: "handle", original: shape[handleKeys[end]], stroke: stroke.id, end,
				axis: line && tangentAxis(stroke[end], line)};
		});
	}
	if (stroke.kind === "arc" && !arcTangentLine(stroke, straights)) {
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
	if (active) {
		const straights = lines();
		for (const control of curveControls(active, resolveShape(active, straights), straights)) {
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
		const endpoint = pickEndpoint(at);
		return picking === "origin" ? endpoint : endpoint ?? clamp(at, canvas);
	}
	if (tool === "select") return undefined;
	const markerHit = snap.mode === "grid" ? undefined : 1.3;
	const existing = draft.length < 2 && connectEndpoint ? pickEndpoint(at, markerHit) : undefined;
	const axis = tool === "arc" && draft.length === 2 ? bisector(draft[0], draft[1]) : undefined;
	return existing ?? snapPoint(at, snap, canvas, {axis, range: pointHitRadius()})?.point;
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
	} else if (mode === "polar") {
		guides = circle(origin, snap.radius, "snap-guide radius-guide")
			+ axisGuide(angleGuide(snap), "snap-guide angle-guide");
	}
	gridGuides.innerHTML = mode === "off" ? "" : guides + (showOrigin ? circle(origin, 0.66, "origin-mark") : "");
}

function axisGuide(axis: Axis, css: string): string {
	const reach = canvas.width + canvasHeight;
	return segment(add(axis.point, scale(axis.direction, -reach)), add(axis.point, scale(axis.direction, reach)), css);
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
	const allowSnap = snap.mode === "polar" && (drag.kind !== "handle" || !axis || fixedCoordinate(axis));
	const targets = allowSnap ? polarDragTargets(snap, drag.original, canvas, axis) : [];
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
	const straights = lines(visible);
	const active = visible.find(stroke => stroke.id === displayedSelection());
	const resolved = active && resolveShape(active, straights);
	const hitRadius = tool === "select" && !picking && visible.length ? pointHitRadius() : 0;
	const controls = hitRadius && active && resolved ? curveControls(active, resolved, straights) : [];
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
		guides.insertAdjacentHTML("beforeend", axisGuide(bisector(a, b), "bisector-guide"));
	}

	pointsLayer.innerHTML = endpoints(visible).filter(endpoint => inside(endpoint, canvas)).map(endpoint => {
		const showMarker = hitRadius || visible.some(stroke => stroke.kind !== "point" && joins(stroke, endpoint));
		return (hitRadius ? circle(endpoint, hitRadius, "point-hit") : "")
			+ (showMarker ? circle(endpoint, 1.12, active && joins(active, endpoint) ? "endpoint highlight" : "endpoint") : "");
	}).join("")
		+ draft.slice(0, 2).filter(endpoint => inside(endpoint, canvas))
			.map(endpoint => circle(endpoint, 1.18, "endpoint highlight")).join("");
	for (const control of controls) {
		if (control.axis) {
			guides.insertAdjacentHTML("beforeend", axisGuide(control.axis,
				control.kind === "center" ? "bisector-guide" : "tangent-guide"));
		}
		const {x, y} = control.original;
		if (!inside(control.original, canvas)) continue;
		const marker = control.kind === "center" ? circle(control.original, 1.2, "handle arc-center")
			: `<rect class="handle" x="${number(x - 1.1)}" y="${number(y - 1.1)}" width="2.2" height="2.2"/>`;
		pointsLayer.insertAdjacentHTML("beforeend", circle(control.original, hitRadius, "point-hit") + marker);
	}
	drawDragGuides();
	cursor.innerHTML = point ? circle(point, 1.78, "aim") + circle(point, 0.48, "aim-center") : "";
	coordinates.value = point ? `x ${(point.x - canvas.left).toFixed(1)}   y ${point.y.toFixed(1)}` : "x —   y —";
}

function setSnapOrigin(point?: Point): void {
	const stroke = point && strokes.find(item => joins(item, point));
	snapAnchor = point && stroke ? {stroke: stroke.id, end: same(stroke.a, point) ? "a" : "b"} : undefined;
	snap.origin = snapAnchor && stroke ? stroke[snapAnchor.end] : undefined;
}

function renderSnapControls(): void {
	const points = endpoints();
	if (snapAnchor) {
		const anchor = strokes.find(stroke => stroke.id === snapAnchor?.stroke);
		if (anchor) snap.origin = anchor[snapAnchor.end];
		else setSnapOrigin(points.find(point => snap.origin && same(point, snap.origin)));
	}
	const anchorIndex = points.findIndex(point => snap.origin && same(point, snap.origin));
	originSelect.replaceChildren(new Option("Image center", "center"), ...points.map((point, index) =>
		new Option(`Endpoint (${+(point.x - canvas.left).toFixed(2)}, ${+point.y.toFixed(2)})`, String(index))));
	originSelect.value = snapAnchor ? String(anchorIndex) : "center";
	pickButtons.origin.disabled = !points.some(point => inside(point, canvas));
	if (pickButtons.origin.disabled && picking === "origin") picking = undefined;
	for (const [target, button] of Object.entries(pickButtons)) {
		button.setAttribute("aria-pressed", String(picking === target));
	}
	get("snap-options").toggleAttribute("hidden", snap.mode === "off");
	gridOptions.hidden = snap.mode !== "grid";
	get("polar-options").toggleAttribute("hidden", snap.mode !== "polar");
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
	const straights = lines();
	let hasMatch = false;
	let hasParallel = false;
	if (stroke.kind === "arc") {
		arcSweep.value = stroke.clockwise ? "clockwise" : "counterclockwise";
		const select = tangentSelect("Tangent", "arc");
		for (const end of ends) {
			for (const line of straights.filter(line => joins(line, stroke[end]))) {
				const label = `${end === "a" ? "Start" : "End"} · Line ${line.id}`;
				const valid = Boolean(tangentCenter(stroke, end, line));
				const match = stroke.tangent;
				const option = new Option(valid ? label : `${label} (parallel chord)`, `${end}:${line.id}`, false,
					valid && match?.end === end && match.line === line.id);
				option.disabled = !valid;
				select.add(option);
				hasMatch ||= valid;
				hasParallel ||= !valid;
			}
		}
		select.disabled = !hasMatch;
	} else {
		for (const end of ends) {
			const select = tangentSelect(end === "a" ? "Start tangent" : "End tangent", end);
			const matches = straights.filter(line => joins(line, stroke[end]));
			for (const line of matches) {
				select.add(new Option(`Line ${line.id}`, String(line.id), false, stroke.tangents?.[end] === line.id));
			}
			select.disabled = !matches.length;
			hasMatch ||= Boolean(matches.length);
		}
	}
	if (!hasMatch) {
		const tip = document.createElement("p");
		tip.className = "small";
		tip.textContent = hasParallel
			? "A straight line parallel to the chord cannot be tangent to this arc."
			: "Connect a straight line to a curve endpoint to set its tangent.";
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
}

function renderArtwork(): void {
	const visible = displayedStrokes();
	const straights = lines(visible);
	const active = displayedSelection();
	const paths = visible.map(stroke => ({id: stroke.id, kind: stroke.kind, d: path(resolveShape(stroke, straights))}));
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
		origin: "Pick an existing endpoint.", radius: "Pick a point on the circle.",
		toward: "Pick a point for the line to pass through.", perpendicular: "Pick a point to set the perpendicular direction.",
	};
	const message = drawingError || (picking ? pickHints[picking]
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

function updateStroke(stroke: Stroke): void {
	commit(strokes.map(item => item.id === stroke.id ? stroke : item));
}

function deleteSelected(): void {
	const stroke = selectedStroke();
	if (!stroke) return;
	clearDraft();
	const next = strokes.filter(item => item.id !== stroke.id);
	selected = next.at(-1)?.id;
	commit(next);
}

function placeGuidePoint(point?: Point): void {
	const origin = snap.origin ?? middle;
	if (!point) drawingError = "Click one of the endpoint dots to set the origin.";
	else if ((picking === "toward" || picking === "perpendicular") && same(point, origin)) {
		drawingError = "Pick a point away from the origin to set the angle.";
	} else {
		if (picking === "origin") setSnapOrigin(point);
		else if (picking === "radius") {
			snap.radius = distance(origin, point);
			radiusInput.value = number(snap.radius);
		} else {
			const degrees = Math.atan2(origin.y - point.y, point.x - origin.x) * 180 / Math.PI;
			snap.angle = ((degrees + (picking === "perpendicular" ? 90 : 0)) % 180 + 180) % 180;
			angleInput.value = number(snap.angle);
		}
		picking = undefined;
		renderSnapControls();
	}
	renderGrid();
	renderBoard();
}

function place(at: Point): void {
	const point = aim(at);
	drawingError = "";
	if (picking) return placeGuidePoint(point);
	if (tool === "select") return;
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

function previewPointDrag(event: PointerEvent, drag: PointDrag): void {
	if (!drag.active && distance(drag.press, {x: event.clientX, y: event.clientY}) < 3) return;
	drag.active = true;
	drag.preview = undefined;
	const at = add(fromClient(event), drag.offset);
	const hitRadius = snap.mode === "grid" ? undefined : 1.3;
	const existing = drag.kind === "endpoint" && !event.altKey ? pickEndpoint(at, hitRadius, drag.original) : undefined;
	const options = {range: pointHitRadius(), original: drag.original};
	const snapped: SnapResult | undefined = existing ? {point: existing} : drag.kind === "handle" && drag.axis
		? snapTangentHandle(at, snap, canvas, drag.axis, options)
		: snapPoint(at, snap, canvas, {...options, axis: drag.kind === "center" ? drag.axis : undefined});
	drawingError = "";
	if (!snapped) {
		drawingError = drag.kind === "center" ? "This snap guide misses the bisector. Choose another guide or turn snapping off."
			: "This snap guide falls outside the canvas.";
	} else if (same(snapped.point, drag.original)) {
		if (snapped.reason) drag.preview = {...snapped, strokes};
	} else {
		const {point} = snapped;
		if (drag.kind === "endpoint") {
			const result = moveEndpoint(strokes, drag.original, point);
			if ("error" in result) drawingError = result.error;
			else drag.preview = {...snapped, strokes: result.strokes};
		} else {
			const stroke = strokes.find(item => item.id === drag.stroke);
			if (drag.kind === "center" && stroke?.kind === "arc") {
				drag.preview = {...snapped, strokes: strokes.map(item => item === stroke ? {...stroke, center: point} : item)};
			} else if (drag.kind === "handle" && stroke?.kind === "bezier") {
				if (same(point, stroke[drag.end])) drawingError = "Keep the handle away from its endpoint.";
				else {
					const moved = {...stroke, [handleKeys[drag.end]]: point};
					drag.preview = {...snapped, strokes: strokes.map(item => item === stroke ? moved : item)};
				}
			}
		}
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
	if (tool !== "select" || picking) return;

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
originSelect.addEventListener("change", () => {
	picking = undefined;
	setSnapOrigin(endpoints()[Number(originSelect.value)]);
	renderSnapControls();
	updateSnap();
});
for (const target of Object.keys(pickButtons) as (keyof typeof pickButtons)[]) {
	pickButtons[target].addEventListener("click", () => {
		picking = picking === target ? undefined : target;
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
for (const field of ["radius", "angle"] as const) {
	const input = field === "radius" ? radiusInput : angleInput;
	input.addEventListener("input", () => {
		if (!input.validity.valid || !Number.isFinite(input.valueAsNumber)) return;
		snap[field] = input.valueAsNumber;
		updateSnap();
	});
	input.addEventListener("blur", () => { input.value = number(snap[field]); });
}
strokeSelect.addEventListener("change", () => {
	clearDraft();
	selected = strokeSelect.value ? Number(strokeSelect.value) : undefined;
	tool = "select";
	render();
});
arcSweep.addEventListener("change", () => {
	const stroke = selectedStroke();
	if (stroke?.kind === "arc") updateStroke({...stroke, clockwise: arcSweep.value === "clockwise"});
});
tangents.addEventListener("change", event => {
	const select = event.target as HTMLSelectElement;
	const stroke = selectedStroke();
	if (stroke?.kind === "bezier") {
		const end = select.dataset.end as End;
		updateStroke({...stroke, tangents: {...stroke.tangents, [end]: select.value ? Number(select.value) : undefined}});
	} else if (stroke?.kind === "arc") {
		const [end, line] = select.value.split(":");
		updateStroke({...stroke, tangent: select.value ? {end: end as End, line: Number(line)} : undefined});
	} else return;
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
	if (key === "backspace" && tool === "select" && (!field || field.tagName === "SELECT")
		&& !event.metaKey && !event.ctrlKey && !event.altKey) {
		event.preventDefault();
		if (!event.repeat) deleteSelected();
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
		if (key === "delete" && tool === "select") deleteSelected();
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

resizeCanvas();
