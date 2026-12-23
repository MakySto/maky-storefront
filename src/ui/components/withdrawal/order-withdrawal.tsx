"use client";

import { useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";

/**
 * The withdrawal form inside the detail of one order.
 *
 * The form is opened in place, so the order never has to travel: the server verified it to render
 * this page, and the form was rendered from that same answer. The only thing the address gains is
 * the fragment below, which names no order and gives no access to anything. Two tabs with two
 * orders are two pages, and there is no shared "last order" for one of them to overwrite.
 *
 * The fragment is in the address so that Back closes the form and a reload keeps it open.
 */
const FRAGMENT = "#odstupenie";

const listeners = new Set<() => void>();
function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	window.addEventListener("popstate", listener);
	window.addEventListener("hashchange", listener);
	return () => {
		listeners.delete(listener);
		window.removeEventListener("popstate", listener);
		window.removeEventListener("hashchange", listener);
	};
}

function useWithdrawalOpen(): boolean {
	return useSyncExternalStore(
		subscribe,
		() => window.location.hash === FRAGMENT,
		() => false,
	);
}

/** Next keeps its own router state in `history.state`; it copies that state into this entry itself. */
function navigate(fragment: string): void {
	const { pathname, search } = window.location;
	window.history.pushState(null, "", `${pathname}${search}${fragment}`);
	for (const listener of listeners) listener();
}

export function OrderWithdrawalLink({ children, className }: { children: ReactNode; className?: string }) {
	const open = useWithdrawalOpen();
	return (
		<a
			href={FRAGMENT}
			aria-current={open ? "true" : undefined}
			className={className}
			onClick={(event) => {
				if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
				event.preventDefault();
				if (!open) navigate(FRAGMENT);
			}}
		>
			{children}
		</a>
	);
}

/**
 * The detail and the form side by side in the tree, one of them shown.
 *
 * Both stay mounted once opened, so going back to look at the order and returning to the form
 * loses nothing the customer has filled in.
 */
export function OrderWithdrawalSection({
	title,
	form,
	children,
}: {
	title: string;
	form: ReactNode;
	children: ReactNode;
}) {
	const open = useWithdrawalOpen();
	const headingRef = useRef<HTMLHeadingElement>(null);
	const wasOpen = useRef(false);

	useEffect(() => {
		if (open && !wasOpen.current) headingRef.current?.focus();
		wasOpen.current = open;
	}, [open]);

	return (
		<>
			<div hidden={open}>{children}</div>
			<section hidden={!open} aria-labelledby="order-withdrawal-heading">
				<div className="mb-6 flex flex-wrap items-center justify-between gap-3">
					<h2
						id="order-withdrawal-heading"
						ref={headingRef}
						tabIndex={-1}
						className="text-text-primary text-xl font-semibold outline-none"
					>
						{title}
					</h2>
					<button
						type="button"
						onClick={() => navigate("")}
						className="text-text-link hover:text-text-link-hover focus-visible:ring-focus-ring inline-flex min-h-11 items-center rounded-md px-1 text-sm underline focus-visible:ring-2 focus-visible:outline-none"
					>
						Späť na detail objednávky
					</button>
				</div>
				{form}
			</section>
		</>
	);
}
