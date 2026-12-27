export type Point = {x: number; y: number};
export type End = "a" | "b";
export type Kind = "point" | "line" | "bezier" | "arc";
type Ends = Record<End, Point>;
type Link = {end: End; line: number};

export type Shape = Ends & (
	| {kind: "point"}
	| {kind: "line"}
	| {kind: "bezier"; c1: Point; c2: Point; tangents?: Partial<Record<End, number>>}
	| {kind: "arc"; center: Point; clockwise: boolean; tangent?: Link}
);
export type Stroke = Shape & {id: number};
export type StraightStroke = Extract<Stroke, {kind: "line"}>;
export type Axis = {point: Point; direction: Point};
export type GridSpacing = "8" | "10" | "12";
export type Snap = {
	mode: "off" | "grid" | "polar";
	origin?: Point;
	spacing: GridSpacing;
	radius: number;
	angle: number;
};
type SnapOptions = {axis?: Axis; range?: number; original?: Point};
export type SnapResult = {point: Point; reason?: Point};
type CanvasBounds = {left: number; right: number};

export const canvasHeight = 100;
export const middle = {x: canvasHeight / 2, y: canvasHeight / 2};
const epsilon = 1e-7;
const tau = 2 * Math.PI;

export const add = (a: Point, b: Point): Point => ({x: a.x + b.x, y: a.y + b.y});
export const subtract = (a: Point, b: Point): Point => ({x: a.x - b.x, y: a.y - b.y});
export const scale = (a: Point, by: number): Point => ({x: a.x * by, y: a.y * by});
export const length = (a: Point): number => Math.hypot(a.x, a.y);
export const distance = (a: Point, b: Point): number => length(subtract(a, b));
export const same = (a: Point, b: Point): boolean => distance(a, b) < epsilon;
const dot = (a: Point, b: Point): number => a.x * b.x + a.y * b.y;
const normal = (a: Point): Point => ({x: -a.y, y: a.x});
const unit = (a: Point): Point => scale(a, 1 / length(a));
const opposite = (end: End): End => end === "a" ? "b" : "a";

export function clamp(point: Point, bounds: CanvasBounds): Point {
	return {x: Math.min(bounds.right, Math.max(bounds.left, point.x)), y: Math.min(canvasHeight, Math.max(0, point.y))};
}

export function inside(point: Point, bounds: CanvasBounds): boolean {
	return point.x >= bounds.left - epsilon && point.x <= bounds.right + epsilon
		&& point.y >= -epsilon && point.y <= canvasHeight + epsilon;
}

function project(point: Point, axis: Axis): Point {
	return add(axis.point, scale(axis.direction, dot(subtract(point, axis.point), axis.direction)));
}

export function bisector(a: Point, b: Point): Axis {
	return {point: scale(add(a, b), 0.5), direction: unit(normal(subtract(b, a)))};
}

function axisCrossing(axis: Axis, coordinate: "x" | "y", value: number): Point[] {
	if (Math.abs(axis.direction[coordinate]) < epsilon) return [];
	return [add(axis.point, scale(axis.direction, (value - axis.point[coordinate]) / axis.direction[coordinate]))];
}

function edges(axis: Axis, bounds: CanvasBounds): Point[] {
	return [...axisCrossing(axis, "x", bounds.left), ...axisCrossing(axis, "x", bounds.right),
		...axisCrossing(axis, "y", 0), ...axisCrossing(axis, "y", canvasHeight)];
}

function circleCrossings(axis: Axis, center: Point, radius: number): Point[] {
	const foot = project(center, axis);
	const remaining = radius ** 2 - distance(foot, center) ** 2;
	if (remaining < -epsilon) return [];
	const shift = scale(axis.direction, Math.sqrt(Math.max(remaining, 0)));
	return [add(foot, shift), subtract(foot, shift)];
}

export function gridLayout(snap: Snap, bounds: CanvasBounds) {
	const divisions = Number(snap.spacing);
	const step = canvasHeight / divisions;
	const columnCount = (bounds.right - bounds.left) / step;
	const columns = Math.round(columnCount);
	// When the width contains a partial cell, keep the center on the grid and split the remainder between the edges.
	const startX = Math.abs(columnCount - columns) < epsilon ? bounds.left
		: (bounds.left + bounds.right) / 2 - Math.floor(columnCount / 2) * step;
	// Align the grid to the selected endpoint while keeping the first block next to the canvas edge.
	const align = (edge: number, anchor: number) => anchor - Math.round((anchor - edge) / step) * step;
	const origin = snap.origin ? {x: align(startX, snap.origin.x), y: align(0, snap.origin.y)} : {x: startX, y: 0};
	const centerOnGrid = Math.abs(columnCount - columns) >= epsilon || columns % 2 === 0;
	return {origin, step, columns, centerOnGrid, blockSize: divisions / 2};
}

export function gridCoordinates(origin: number, step: number, min = 0, max = canvasHeight): number[] {
	const first = Math.ceil((min - origin - epsilon) / step);
	const last = Math.floor((max - origin + epsilon) / step);
	return Array.from({length: last - first + 1}, (_, index) => origin + (index + first) * step);
}

function nearestPoint(pointer: Point, candidates: Point[], bounds: CanvasBounds): Point | undefined {
	return candidates.filter(point => inside(point, bounds)).reduce<Point | undefined>((nearest, point) =>
		!nearest || distance(pointer, point) < distance(pointer, nearest) ? point : nearest, undefined);
}

export function angleGuide(snap: Snap): Axis {
	const radians = snap.angle * Math.PI / 180;
	return {point: snap.origin ?? middle, direction: {x: Math.cos(radians), y: -Math.sin(radians)}};
}

function lineTargets(pointer: Point, line: Axis, bounds: CanvasBounds, constraint?: Axis): Point[] {
	const perpendicular = normal(line.direction);
	const offset = constraint ? dot(subtract(line.point, constraint.point), perpendicular) : 0;
	const approach = constraint ? dot(constraint.direction, perpendicular) : 0;
	if (constraint && Math.abs(approach) >= epsilon) {
		return [add(constraint.point, scale(constraint.direction, offset / approach))];
	}
	return Math.abs(offset) < epsilon ? [project(pointer, line), ...edges(line, bounds)] : [];
}

function circleTargets(pointer: Point, origin: Point, radius: number, bounds: CanvasBounds, constraint?: Axis): Point[] {
	if (constraint) return circleCrossings(constraint, origin, radius);
	const direction = same(pointer, origin) ? {x: 1, y: 0} : unit(subtract(pointer, origin));
	const borders: Axis[] = [
		{point: {x: 0, y: 0}, direction: {x: 1, y: 0}},
		{point: {x: 0, y: canvasHeight}, direction: {x: 1, y: 0}},
		{point: {x: bounds.left, y: 0}, direction: {x: 0, y: 1}},
		{point: {x: bounds.right, y: 0}, direction: {x: 0, y: 1}},
	];
	return [add(origin, scale(direction, radius)), ...borders.flatMap(border => circleCrossings(border, origin, radius))];
}

function onAxis(point: Point, axis?: Axis): boolean {
	return !axis || same(point, project(point, axis));
}

export function polarDragTargets(snap: Snap, original: Point, bounds: CanvasBounds, axis?: Axis): Required<SnapResult>[] {
	const line = angleGuide(snap);
	const origin = line.point;
	const foot = project(original, line);
	const perpendicular = subtract(original, foot);
	const targets = [{point: foot, reason: same(original, foot) ? normal(line.direction) : unit(perpendicular)}];
	if (!same(original, origin)) {
		const radial = unit(subtract(original, origin));
		targets.push({point: add(origin, scale(radial, snap.radius)), reason: scale(radial, -1)},
			{point: subtract(origin, scale(radial, snap.radius)), reason: radial});
	}
	return targets.filter(({point}) => inside(point, bounds) && onAxis(point, axis));
}

function snapPolar(pointer: Point, snap: Snap, bounds: CanvasBounds, options: SnapOptions): SnapResult {
	const {axis, original, range = 0} = options;
	const line = angleGuide(snap);
	const origin = line.point;
	const center = inside(origin, bounds) && onAxis(origin, axis) && distance(pointer, origin) <= range ? origin : undefined;
	const nearLine = distance(pointer, project(pointer, line)) <= range;
	const nearCircle = Math.abs(distance(pointer, origin) - snap.radius) <= range;
	const joint = nearLine && nearCircle
		? nearestPoint(pointer, circleCrossings(line, origin, snap.radius).filter(point => onAxis(point, axis)), bounds) : undefined;
	const intersection = joint && (!center || distance(pointer, joint) <= distance(pointer, center)) ? joint : undefined;

	if (original) {
		const nearest = polarDragTargets(snap, original, bounds, axis).filter(target => (!intersection || same(target.point, intersection))
			&& distance(pointer, target.point) <= range).sort((a, b) => distance(pointer, a.point) - distance(pointer, b.point))[0];
		if (nearest && (intersection || !center || distance(pointer, nearest.point) <= distance(pointer, center))) return nearest;
	}
	const target = intersection ?? center;
	if (target) return {point: target};

	const candidates = [
		...(nearLine ? lineTargets(pointer, line, bounds, axis) : []),
		...(nearCircle ? circleTargets(pointer, origin, snap.radius, bounds, axis) : []),
	].filter(point => onAxis(point, axis) && distance(pointer, point) <= range);
	return {point: nearestPoint(pointer, candidates, bounds) ?? pointer};
}

export function snapPoint(pointer: Point, snap: Snap, bounds: CanvasBounds, options: SnapOptions = {}): SnapResult | undefined {
	const {axis} = options;
	if (snap.mode === "grid") {
		const {origin, step} = gridLayout(snap, bounds);
		const rows = gridCoordinates(origin.y, step);
		const candidates = gridCoordinates(origin.x, step, bounds.left, bounds.right).flatMap(x => rows.map(y => ({x, y})));
		const point = nearestPoint(pointer, axis ? candidates.filter(point => same(point, project(point, axis))) : candidates,
			bounds);
		return point && {point};
	}
	const point = axis ? nearestPoint(pointer, [project(pointer, axis), ...edges(axis, bounds)], bounds) : clamp(pointer, bounds);
	if (!point) return undefined;
	return snap.mode === "polar" ? snapPolar(point, snap, bounds, options) : {point};
}

export function fixedCoordinate(axis: Axis): "x" | "y" | undefined {
	return axis.direction.x === 0 ? "x" : axis.direction.y === 0 ? "y" : undefined;
}

export function snapTangentHandle(pointer: Point, snap: Snap, bounds: CanvasBounds, axis: Axis, options: SnapOptions) {
	const fixed = fixedCoordinate(axis);
	const free: Snap = {...snap, mode: "off"};
	if (!fixed) return snapPoint(pointer, free, bounds, {axis});

	// Keep the grid spacing and alignment along the moving coordinate even when the tangent is off-grid.
	const settings = snap.mode === "grid"
		? {...snap, origin: {...gridLayout(snap, bounds).origin, [fixed]: axis.point[fixed]}}
		: snap;
	return snapPoint(pointer, settings, bounds, {...options, axis}) ?? snapPoint(pointer, free, bounds, {axis});
}

export function joins(stroke: Ends, point: Point): boolean {
	return same(stroke.a, point) || same(stroke.b, point);
}

export function tangentCenter(arc: Ends, end: End, line: StraightStroke): Point | undefined {
	const direction = unit(normal(subtract(line.b, line.a)));
	const chord = subtract(arc[opposite(end)], arc[end]);
	const projection = dot(chord, direction);
	if (Math.abs(projection) < epsilon) return undefined;
	return add(arc[end], scale(direction, dot(chord, chord) / (2 * projection)));
}

export function tangentAxis(endpoint: Point, line: StraightStroke): Axis {
	const other = same(line.a, endpoint) ? line.b : line.a;
	return {point: endpoint, direction: unit(subtract(endpoint, other))};
}

export function bezierTangentLine(shape: Extract<Shape, {kind: "bezier"}>, end: End, lines: readonly StraightStroke[]) {
	return lines.find(line => line.id === shape.tangents?.[end] && joins(line, shape[end]));
}

export function arcTangentLine(shape: Extract<Shape, {kind: "arc"}>, lines: readonly StraightStroke[]) {
	const match = shape.tangent;
	return match && lines.find(line => line.id === match.line && joins(line, shape[match.end]));
}

function tangentHandle(endpoint: Point, handle: Point, line: StraightStroke): Point {
	const {direction} = tangentAxis(endpoint, line);
	const delta = subtract(handle, endpoint);
	const signedLength = dot(direction, delta) < -epsilon ? -length(delta) : length(delta);
	return add(endpoint, scale(direction, signedLength));
}

export function resolveShape(shape: Shape, lines: readonly StraightStroke[]): Shape {
	if (shape.kind === "bezier") {
		const start = bezierTangentLine(shape, "a", lines);
		const end = bezierTangentLine(shape, "b", lines);
		return {...shape,
			c1: start ? tangentHandle(shape.a, shape.c1, start) : shape.c1,
			c2: end ? tangentHandle(shape.b, shape.c2, end) : shape.c2};
	}
	if (shape.kind === "arc" && shape.tangent) {
		const line = arcTangentLine(shape, lines);
		const center = line && tangentCenter(shape, shape.tangent.end, line);
		if (center) return {...shape, center};
	}
	return shape;
}

export function moveEndpoint(strokes: readonly Stroke[], from: Point, to: Point): {strokes: Stroke[]} | {error: string} {
	if (strokes.some(stroke => (same(stroke.a, from) && same(stroke.b, to))
		|| (same(stroke.b, from) && same(stroke.a, to)))) {
		return {error: "Keep the two endpoints of each stroke apart."};
	}

	const shift = subtract(to, from);
	const moved = strokes.map(stroke => {
		const start = same(stroke.a, from);
		const end = same(stroke.b, from);
		if (!start && !end) return stroke;

		const a = start ? to : stroke.a;
		const b = end ? to : stroke.b;
		if (stroke.kind === "bezier") {
			return {...stroke, a, b, c1: start ? add(stroke.c1, shift) : stroke.c1,
				c2: end ? add(stroke.c2, shift) : stroke.c2};
		}
		if (stroke.kind === "arc") {
			const before = bisector(stroke.a, stroke.b);
			const after = bisector(a, b);
			// Carry the center with the chord's rotation and scale to preserve the arc's sweep.
			const offset = dot(subtract(stroke.center, before.point), before.direction);
			const center = add(after.point, scale(after.direction, offset * distance(a, b) / distance(stroke.a, stroke.b)));
			return {...stroke, a, b, center};
		}
		return {...stroke, a, b};
	});

	for (const stroke of moved) {
		if (stroke.kind !== "arc" || !stroke.tangent) continue;
		const {end, line: id} = stroke.tangent;
		const line = moved.find(item => item.id === id);
		if (line?.kind === "line" && joins(line, stroke[end]) && !tangentCenter(stroke, end, line)) {
			return {error: "This position makes an arc's chord parallel to its tangent."};
		}
	}
	return {strokes: moved};
}

export function number(value: number): string {
	return String(Number(value.toFixed(8)));
}

function coordinates(point: Point): string {
	return `${number(point.x)} ${number(point.y)}`;
}

export function path(shape: Shape): string {
	const start = `M ${coordinates(shape.a)}`;
	const end = coordinates(shape.b);
	switch (shape.kind) {
		case "point":
		case "line":
			return `${start} L ${end}`;
		case "bezier":
			return `${start} C ${coordinates(shape.c1)} ${coordinates(shape.c2)} ${end}`;
		case "arc": {
			const a = subtract(shape.a, shape.center);
			const b = subtract(shape.b, shape.center);
			const radius = number(length(a));
			const angle = Math.atan2(b.y, b.x) - Math.atan2(a.y, a.x);
			const sweep = ((shape.clockwise ? angle : -angle) + tau) % tau;
			return `${start} A ${radius} ${radius} 0 ${sweep > Math.PI ? 1 : 0} ${Number(shape.clockwise)} ${end}`;
		}
	}
}

export type FontFit = {advance: number; sideBearing: number; top: number; bottom: number; stroke: number; descent: number};
const pointScale = {large: 1.30, small: 1.50} as const;
export type TextSize = keyof typeof pointScale;

export function canvasLayout(fit: FontFit, widthMultiplier: number, pointPadding?: TextSize) {
	const width = canvasHeight * widthMultiplier;
	const left = middle.x - width / 2;
	const advance = fit.advance * widthMultiplier;
	const scaleToFont = Math.min((advance - 2 * fit.sideBearing - fit.stroke) / width,
		(fit.bottom - fit.top - fit.stroke) / canvasHeight);
	const strokeWidth = fit.stroke / scaleToFont;
	const pointWidth = strokeWidth * pointScale[pointPadding ?? "large"];
	const inkStroke = pointPadding ? pointWidth : strokeWidth;
	const inkWidth = (width + inkStroke) * scaleToFont;
	const inkHeight = (canvasHeight + inkStroke) * scaleToFont;
	const inkLeft = (advance - inkWidth) / 2;
	const inkTop = (fit.top + fit.bottom - inkHeight) / 2;
	const inkBox = [left - inkStroke / 2, -inkStroke / 2, width + inkStroke, canvasHeight + inkStroke] as const;
	return {left, right: left + width, width, advance, strokeWidth, pointWidth, inkWidth, inkHeight, inkLeft, inkTop, inkBox};
}

export function svgMarkup(paths: readonly {d: string; kind: Kind}[], fit: FontFit, widthMultiplier: number, textSize: TextSize): string {
	const pointPadding = paths.some(path => path.kind === "point") ? textSize : undefined;
	const {advance, strokeWidth, pointWidth, inkWidth, inkHeight, inkLeft, inkTop, inkBox} =
		canvasLayout(fit, widthMultiplier, pointPadding);

	return [
		`<svg xmlns="http://www.w3.org/2000/svg" width="${number(advance / 1000)}em" height="1em" viewBox="0 0 ${advance} 1000" style="vertical-align: -${number(fit.descent / 1000)}em" role="img" aria-label="Symbol">`,
		`  <svg x="${number(inkLeft)}" y="${number(inkTop)}" width="${number(inkWidth)}" height="${number(inkHeight)}" viewBox="${inkBox.map(number).join(" ")}" overflow="hidden">`,
		`    <g fill="none" stroke="currentColor" stroke-width="${number(strokeWidth)}" stroke-linecap="round" stroke-linejoin="round">`,
		...paths.map(({d, kind}) => `      <path d="${d}"${kind === "point" ? ` stroke-width="${number(pointWidth)}"` : ""}/>`),
		"    </g>",
		"  </svg>",
		"</svg>",
	].join("\n");
}
