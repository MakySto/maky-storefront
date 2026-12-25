"use client";

import { useEffect } from "react";

/**
 * The ratings and questions arrive after the page, so the browser has already given up on `#otazky` from an
 * e-mail. When the section it asked for appears, the page goes there once.
 */
export function HashTarget({ id }: { id: string }) {
	useEffect(() => {
		if (window.location.hash === `#${id}`) document.getElementById(id)?.scrollIntoView();
	}, [id]);
	return null;
}
