/**
 * The arithmetic of zooming a photograph inside its stage (`use-photo-zoom.ts`). Points and offsets are CSS
 * pixels from the centre of the stage; the photograph is drawn there by `object-fit: contain` and then moved by
 * `x`, `y` and enlarged by `scale`.
 */

export interface Box {
	width: number;
	height: number;
}

export interface Point {
	x: number;
	y: number;
}

export interface PhotoView extends Point {
	scale: number;
}

export const FITTED_VIEW: PhotoView = { scale: 1, x: 0, y: 0 };

/** One click or double tap goes no further than this; the wheel and two fingers go on to the limit. */
const STEP_SCALE = 2.5;
const BUTTON_STEP = 1.6;
const LEAST_LIMIT = 1.6;
const MOST_LIMIT = 4;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** The room the photograph really takes inside its stage. */
export function fittedSize(stage: Box, photo: Box): Box {
	if (!photo.width || !photo.height) return stage;
	const ratio = Math.min(stage.width / photo.width, stage.height / photo.height);
	return { width: photo.width * ratio, height: photo.height * ratio };
}

/**
 * How far this photograph may be enlarged: until one of its own pixels is one CSS pixel, so a 3000 px
 * photograph opens up to its detail and a small one is not blown up into a blur.
 */
export function zoomLimit(fitted: Box, photoWidth: number): number {
	return fitted.width > 0 ? clamp(photoWidth / fitted.width, LEAST_LIMIT, MOST_LIMIT) : LEAST_LIMIT;
}

export function zoomStep(limit: number): number {
	return Math.min(limit, STEP_SCALE);
}

/** One press of the + button. The last press goes to the limit itself, not to a step that changes nothing. */
export function stepIn(scale: number, limit: number): number {
	const next = scale * BUTTON_STEP;
	return next * 1.15 >= limit ? Math.max(scale, limit) : next;
}

/** One press of the − button; close to the whole photograph it is the whole photograph. */
export function stepOut(scale: number): number {
	const next = scale / BUTTON_STEP;
	return next <= 1.15 ? 1 : next;
}

/** Keeps the enlarged photograph over the stage: no dragging it away, no gap along an edge it can cover. */
export function keepInStage(view: PhotoView, stage: Box, fitted: Box): PhotoView {
	if (view.scale <= 1) return FITTED_VIEW;
	const roomX = Math.max(0, (fitted.width * view.scale - stage.width) / 2);
	const roomY = Math.max(0, (fitted.height * view.scale - stage.height) / 2);
	return { scale: view.scale, x: clamp(view.x, -roomX, roomX), y: clamp(view.y, -roomY, roomY) };
}

/** Changes the scale and brings what was under `from` to `to` (the same point, unless two fingers also move). */
export function zoomAround(view: PhotoView, scale: number, from: Point, to: Point = from): PhotoView {
	const change = scale / view.scale;
	return { scale, x: to.x - (from.x - view.x) * change, y: to.y - (from.y - view.y) * change };
}

/**
 * Whether the optimizer's answer already holds every pixel of the stored photograph. It never enlarges, so an
 * answer narrower than the width it was asked for is the whole source, and the stored file would add nothing.
 *
 * An answer exactly as wide as asked says nothing: a 1200 px photograph and a 3000 px one both answer 1200 to
 * `w=1200`. It counts as "not whole", and a zoom loads the stored file. For a photograph that happens to be 1200
 * or 1920 px wide that is one needless download; the other guess would keep a 3000 px photograph blurred.
 */
export function holdsWholePhoto(imageUrl: string, width: number): boolean {
	const asked = Number(/[?&]w=(\d+)/.exec(imageUrl)?.[1]);
	return asked > 0 && width > 0 && width < asked;
}
