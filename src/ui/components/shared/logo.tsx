import Image from "next/image";

interface LogoProps {
	className?: string;
	inverted?: boolean;
	showSlogan?: boolean;
	slogan?: string;
}

export const Logo = ({ className, inverted = false, showSlogan = false, slogan }: LogoProps) => {
	return (
		<div className={`flex min-w-0 items-center gap-2 sm:gap-3 ${className ?? ""}`}>
			<Image
				src="/logo-deer.webp"
				alt=""
				width={44}
				height={44}
				// Under 360px the row leaves the lockup less than the wordmark and the deer need together (at 320px: 104px
				// for 36px of deer and a 104px wordmark), so the wordmark was cut to "MAKY.ST…". The name matters more than the
				// mark, so the mark gives way and the name is a touch smaller.
				className={`h-7 w-7 shrink-0 max-[359px]:hidden sm:h-11 sm:w-11 lg:h-12 lg:w-12 ${
					inverted ? "brightness-0 invert" : ""
				}`}
				priority
			/>
			<div className="flex min-w-0 flex-col">
				<span
					className={`truncate text-[0.9375rem] leading-tight font-bold tracking-tight min-[360px]:text-base sm:text-xl lg:text-[1.375rem] ${
						inverted ? "text-white" : "text-copper-600"
					}`}
				>
					MAKY.STORE
				</span>
				{showSlogan && slogan && (
					// aria-hidden: the logo link is labelled "MAKY.STORE". Leaving the slogan
					// in the accessible name both made it a mouthful to hear and tripped the
					// visible-label/accessible-name match rule, since the label named only part
					// of the visible text.
					<span
						aria-hidden
						// The slogan is WIDER than the wordmark (130px vs 104px at their mobile
						// sizes), so it is what decides how much room the lockup needs. Rather
						// than hide it on small phones, it shrinks: 10px with tighter tracking
						// measures ~108px and fits the 112px a 360px viewport leaves after the
						// hamburger and the three action icons. `truncate` stays as the backstop
						// for anything narrower than ~340px.
						className={`truncate text-[0.625rem] leading-tight font-medium tracking-tight sm:text-[0.6875rem] sm:tracking-wide lg:text-xs ${
							inverted ? "text-neutral-400" : "text-copper-600"
						}`}
					>
						{slogan}
					</span>
				)}
			</div>
		</div>
	);
};
