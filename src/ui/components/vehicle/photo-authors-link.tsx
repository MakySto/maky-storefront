import { LinkWithChannel } from "@/ui/atoms/link-with-channel";

/**
 * Wherever a car photo is shown the licences ask for a way to its author, not for the name beside the car (owner,
 * 2026-12-22). The caller shows it only with a photo that names somebody (`VehiclePicture.credited`). A server
 * component hands over the market's own address, as everywhere (`channelHref`).
 */
export function PhotoAuthorsLink({
	href,
	label,
	onClick,
}: {
	href: string;
	label: string;
	onClick?: () => void;
}) {
	return (
		<LinkWithChannel
			href={href}
			prefetch={false}
			onClick={onClick}
			className="text-text-secondary focus-visible:ring-ring -my-3 inline-block rounded-xs py-3 text-sm underline underline-offset-4 focus-visible:ring-2 focus-visible:outline-hidden"
		>
			{label}
		</LinkWithChannel>
	);
}
