"use client";

import { useCallback, useRef } from "react";

/**
 * The name of one attempt to send something. The same content keeps its name, so sending it again after a
 * lost answer returns what was stored the first time. Changed content is a new attempt.
 */
export function useAttempt(): (content: unknown) => string {
	const last = useRef<{ content: string; id: string } | null>(null);
	return useCallback((content) => {
		const text = JSON.stringify(content);
		if (last.current?.content !== text) last.current = { content: text, id: crypto.randomUUID() };
		return last.current.id;
	}, []);
}
