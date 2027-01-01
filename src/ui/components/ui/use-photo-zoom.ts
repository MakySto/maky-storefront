"use client";

import * as React from "react";

import {
	FITTED_VIEW,
	fittedSize,
	holdsWholePhoto,
	keepInStage,
	stepIn,
	stepOut,
	zoomAround,
	zoomLimit,
	zoomStep,
	type Box,
	type PhotoView,
	type Point,
} from "@/lib/photo-zoom";

/** A finger or a mouse that moved less than this stayed where it was: a tap, not a drag. */
const STILL_PX = 8;
const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_PX = 30;
const CENTRE: Point = { x: 0, y: 0 };

interface Gesture {
	view: PhotoView;
	/** Where the finger (or the middle of two) started, and how far apart two of them were. */
	centre: Point;
	spread: number;
	moved: boolean;
	pinched: boolean;
}

const middle = ([a, b = a]: Point[]): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** The browser's own magnification of the page (a pinch outside the photograph, an accessibility setting). */
function subscribeToPageZoom(onChange: () => void) {
	window.visualViewport?.addEventListener("resize", onChange);
	return () => window.visualViewport?.removeEventListener("resize", onChange);
}
const readPageZoom = () => (window.visualViewport?.scale ?? 1) > 1.01;

/**
 * Zooming the photograph in the lightbox: click or wheel with a mouse, double tap or two fingers on a phone,
 * the buttons and the arrow keys with a keyboard. At the fitted size a drag of one finger is a swipe and goes to
 * `onSwipe`; enlarged, it moves the photograph.
 *
 * `originalWanted` turns true at the first zoom of a photograph whose stored file has more to show than the
 * optimizer's picture on the stage. Nobody who only looks at the gallery downloads that file.
 */
export function usePhotoZoom(
	stageRef: React.RefObject<HTMLDivElement | null>,
	onSwipe: (deltaX: number, deltaY: number) => void,
) {
	const [view, setView] = React.useState<PhotoView>(FITTED_VIEW);
	const [dragging, setDragging] = React.useState(false);
	const [originalWanted, setOriginalWanted] = React.useState(false);
	/** How far the photograph on the stage goes; 0 until there is one. Grows when the stored file arrives. */
	const [limit, setLimit] = React.useState(0);
	const viewRef = React.useRef<PhotoView>(FITTED_VIEW);
	const photo = React.useRef({ width: 0, whole: false });
	const pointers = React.useRef(new Map<number, Point>());
	const gesture = React.useRef<Gesture | null>(null);
	const lastTap = React.useRef<{ at: number; point: Point } | null>(null);
	const pageZoomed = React.useSyncExternalStore(subscribeToPageZoom, readPageZoom, () => false);

	const show = React.useCallback((next: PhotoView) => {
		viewRef.current = next;
		setView(next);
		if (next.scale > 1 && !photo.current.whole) setOriginalWanted(true);
	}, []);

	/** Null while the stage shows no photograph: nothing to enlarge. */
	const measure = React.useCallback((): { stage: Box; fitted: Box; limit: number } | null => {
		const element = stageRef.current;
		const image = element?.querySelector("img");
		if (!element || !image?.naturalWidth) return null;
		const stage = { width: element.clientWidth, height: element.clientHeight };
		const fitted = fittedSize(stage, { width: image.naturalWidth, height: image.naturalHeight });
		return { stage, fitted, limit: zoomLimit(fitted, photo.current.width) };
	}, [stageRef]);
	const noteLimit = React.useCallback(() => setLimit(measure()?.limit ?? 0), [measure]);

	const zoomTo = React.useCallback(
		(from: PhotoView, wanted: number, at: Point, to?: Point) => {
			const now = measure();
			if (!now) return;
			const scale = Math.min(Math.max(wanted, 1), Math.max(now.limit, from.scale));
			show(keepInStage(zoomAround(from, scale, at, to), now.stage, now.fitted));
		},
		[measure, show],
	);

	const toggle = (at: Point = CENTRE) => {
		if (viewRef.current.scale > 1) return show(FITTED_VIEW);
		zoomTo(FITTED_VIEW, zoomStep(measure()?.limit ?? 1), at);
	};

	/** One press of + or −: the middle of what is on the stage stays in the middle. */
	const closer = () => zoomTo(viewRef.current, stepIn(viewRef.current.scale, measure()?.limit ?? 1), CENTRE);
	const further = () => zoomTo(viewRef.current, stepOut(viewRef.current.scale), CENTRE);

	const moveBy = (x: number, y: number) => {
		const now = measure();
		const from = viewRef.current;
		if (now) show(keepInStage({ ...from, x: from.x + x, y: from.y + y }, now.stage, now.fitted));
	};

	const reset = React.useCallback(() => {
		viewRef.current = FITTED_VIEW;
		photo.current = { width: 0, whole: false };
		gesture.current = null;
		lastTap.current = null;
		pointers.current.clear();
		setView(FITTED_VIEW);
		setDragging(false);
		setOriginalWanted(false);
		setLimit(0);
	}, []);

	/** The stage's own picture: `naturalWidth` of an image with a `srcset` is not its pixels, a bare copy's is. */
	const noteStagePicture = (image: HTMLImageElement) => {
		const url = image.currentSrc;
		noteLimit();
		const copy = new Image();
		copy.onload = () => {
			if (stageRef.current?.querySelector("img")?.currentSrc !== url) return;
			photo.current = {
				width: Math.max(photo.current.width, copy.naturalWidth),
				whole: holdsWholePhoto(url, copy.naturalWidth),
			};
			noteLimit();
		};
		copy.src = url;
	};
	const noteOriginal = (image: HTMLImageElement) => {
		photo.current.width = Math.max(photo.current.width, image.naturalWidth);
		noteLimit();
	};

	const fromCentre = (event: { clientX: number; clientY: number }): Point => {
		const box = stageRef.current!.getBoundingClientRect();
		return { x: event.clientX - box.left - box.width / 2, y: event.clientY - box.top - box.height / 2 };
	};

	React.useEffect(() => {
		const stage = stageRef.current;
		if (!stage) return;
		// React listens to the wheel passively, and then the page scrolls or zooms along.
		const onWheel = (event: WheelEvent) => {
			event.preventDefault();
			const box = stage.getBoundingClientRect();
			const at = {
				x: event.clientX - box.left - box.width / 2,
				y: event.clientY - box.top - box.height / 2,
			};
			// `ctrlKey` is how a trackpad reports two fingers; its steps are finer than a wheel's.
			const speed = event.ctrlKey ? 0.01 : 0.002;
			const pixels = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16 : event.deltaY;
			zoomTo(viewRef.current, viewRef.current.scale * Math.exp(-pixels * speed), at);
		};
		stage.addEventListener("wheel", onWheel, { passive: false });
		// A turned phone or a resized window: the old position means nothing in the new stage.
		const resize = new ResizeObserver(() => {
			if (viewRef.current.scale > 1) show(FITTED_VIEW);
			noteLimit();
		});
		resize.observe(stage);
		return () => {
			stage.removeEventListener("wheel", onWheel);
			resize.disconnect();
		};
	}, [noteLimit, show, stageRef, zoomTo]);

	const begin = (flags: Pick<Gesture, "moved" | "pinched">) => {
		const points = [...pointers.current.values()];
		gesture.current = {
			...flags,
			view: viewRef.current,
			centre: middle(points),
			spread: points.length > 1 ? distance(points[0], points[1]) : 0,
		};
	};

	const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
		// While the page itself is magnified the finger moves the page, as everywhere else on it.
		if (pageZoomed || pointers.current.size > 1) return;
		if (event.pointerType === "mouse" && event.button !== 0) return;
		event.currentTarget.setPointerCapture(event.pointerId);
		pointers.current.set(event.pointerId, fromCentre(event));
		const pinched = pointers.current.size > 1;
		begin({ moved: pinched, pinched });
	};

	const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
		const start = gesture.current;
		if (!start || !pointers.current.has(event.pointerId)) return;
		pointers.current.set(event.pointerId, fromCentre(event));
		const points = [...pointers.current.values()];
		const centre = middle(points);
		if (!start.moved && distance(centre, start.centre) < STILL_PX) return;
		start.moved = true;
		if (start.spread) {
			setDragging(true);
			zoomTo(
				start.view,
				start.view.scale * (distance(points[0], points[1]) / start.spread),
				start.centre,
				centre,
			);
		} else if (start.view.scale > 1) {
			setDragging(true);
			zoomTo(start.view, start.view.scale, start.centre, centre);
		}
	};

	const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
		const start = gesture.current;
		if (!start || !pointers.current.delete(event.pointerId)) return;
		// One finger of two lifted: the other goes on moving the photograph from where it is.
		if (pointers.current.size) return begin({ moved: true, pinched: true });
		gesture.current = null;
		setDragging(false);

		const point = fromCentre(event);
		if (start.pinched) return;
		if (start.moved) {
			if (start.view.scale <= 1 && event.pointerType !== "mouse") {
				onSwipe(point.x - start.centre.x, point.y - start.centre.y);
			}
			return;
		}
		if (event.pointerType === "mouse") return toggle(point);
		const tap = lastTap.current;
		const again =
			tap && event.timeStamp - tap.at < DOUBLE_TAP_MS && distance(tap.point, point) < DOUBLE_TAP_PX;
		lastTap.current = again ? null : { at: event.timeStamp, point };
		if (again) toggle(point);
	};

	const onPointerCancel = (event: React.PointerEvent<HTMLDivElement>) => {
		if (!pointers.current.delete(event.pointerId)) return;
		if (pointers.current.size) return begin({ moved: true, pinched: true });
		gesture.current = null;
		setDragging(false);
	};

	return {
		/** Spread on the stage. Its own pinch needs the browser's switched off there, and only there. */
		stageProps: {
			onPointerDown,
			onPointerMove,
			onPointerUp,
			onPointerCancel,
			style: { touchAction: pageZoomed ? "auto" : "none" } satisfies React.CSSProperties,
		},
		photoStyle: {
			transform: view.scale > 1 ? `translate(${view.x}px, ${view.y}px) scale(${view.scale})` : undefined,
		} satisfies React.CSSProperties,
		scale: view.scale,
		zoomed: view.scale > 1,
		canGoCloser: view.scale < limit - 0.01,
		dragging,
		originalWanted,
		closer,
		further,
		fit: () => show(FITTED_VIEW),
		moveBy,
		reset,
		noteStagePicture,
		noteOriginal,
	};
}
