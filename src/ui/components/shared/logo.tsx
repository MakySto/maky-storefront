import Image from "next/image";

interface LogoProps {
	className?: string;
	inverted?: boolean;
	showSlogan?: boolean;
	slogan?: string;
}

export const Logo = ({ className, inverted = false, showSlogan = false, slogan }: LogoProps) => {
	return (
		<div className={`flex min-w-0 items-center gap-1 min-[360px]:gap-2 sm:gap-3 ${className ?? ""}`}>
			<Image
				src="/logo-deer.webp"
				alt=""
				width={44}
				height={44}
				// The mark and the whole wordmark fit together even on 320px screens.
				className={`size-6 shrink-0 min-[360px]:size-8 sm:size-11 lg:size-12 ${
					inverted ? "brightness-0 invert" : ""
				}`}
				priority
			/>
			<div className="flex min-w-0 flex-col">
				<span
					className={`truncate text-[0.8125rem] leading-tight font-extrabold tracking-[-0.035em] min-[360px]:text-base min-[390px]:text-lg sm:text-xl lg:text-[1.4375rem] ${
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
						// Keep the slogan off the smallest phones rather than truncating it.
						className={`hidden truncate text-[0.625rem] leading-tight font-medium tracking-tight min-[360px]:block sm:text-[0.6875rem] sm:tracking-wide lg:text-xs ${
							inverted ? "text-neutral-400" : "text-brand"
						}`}
					>
						{slogan}
					</span>
				)}
			</div>
		</div>
	);
};
