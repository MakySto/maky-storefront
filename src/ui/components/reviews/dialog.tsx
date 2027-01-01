"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The browser's own modal dialog: it holds the keyboard inside, closes on Escape and gives the focus back to
 * the button that opened it. Mounted while it is open.
 */
export function Dialog({
	title,
	closeLabel,
	onClose,
	wide = false,
	children,
}: {
	title: string;
	closeLabel: string;
	onClose: () => void;
	wide?: boolean;
	children: ReactNode;
}) {
	const ref = useRef<HTMLDialogElement>(null);
	const heading = useId();

	useEffect(() => {
		const dialog = ref.current;
		const opener = document.activeElement;
		const overflow = document.documentElement.style.overflow;
		document.documentElement.style.overflow = "hidden";
		dialog?.showModal();
		return () => {
			document.documentElement.style.overflow = overflow;
			dialog?.close();
			if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
		};
	}, []);

	return (
		<dialog
			ref={ref}
			aria-labelledby={heading}
			onCancel={(event) => {
				event.preventDefault();
				onClose();
			}}
			onClick={(event) => {
				if (event.target === event.currentTarget) onClose();
			}}
			className={cn(
				"bg-surface-elevated text-text-primary backdrop:bg-overlay m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto rounded-sm p-0 shadow-xl",
				wide ? "max-w-4xl" : "max-w-lg",
			)}
		>
			<div className="p-5 sm:p-7">
				<div className="mb-4 flex items-start justify-between gap-4">
					<h2 id={heading} className="text-lg font-bold tracking-[-0.01em] text-balance">
						{title}
					</h2>
					<button
						type="button"
						onClick={onClose}
						aria-label={closeLabel}
						className="hover:bg-surface-muted focus-visible:ring-ring -mt-2 -mr-2 grid size-11 shrink-0 place-items-center rounded-xs focus-visible:ring-2 focus-visible:outline-hidden"
					>
						<X className="size-5" aria-hidden />
					</button>
				</div>
				{children}
			</div>
		</dialog>
	);
}
