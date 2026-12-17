/** Align the three ways into the catalogue, even if a translated heading wraps. */
export function HomeHeading({ children }: { children: string }) {
	return (
		<h2 className="text-text-primary before:bg-brand flex items-center gap-3 text-[1.4375rem] leading-tight font-extrabold tracking-[-0.03em] text-balance before:h-0.5 before:w-6 before:shrink-0 sm:gap-4 sm:text-[2rem] sm:before:w-9">
			{children}
		</h2>
	);
}
