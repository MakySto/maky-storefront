import { type ReactNode } from "react";

/** A shared heading for the sections of a checkout step. */
export function CheckoutHeading({ children }: { children: ReactNode }) {
	return (
		<h2 className="flex items-center gap-2.5 text-xl leading-tight font-bold tracking-tight text-balance sm:gap-3 sm:text-2xl">
			<span className="bg-brand h-0.5 w-5 shrink-0 sm:w-6" aria-hidden />
			{children}
		</h2>
	);
}
