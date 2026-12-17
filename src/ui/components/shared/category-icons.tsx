import { type ReactElement, type ReactNode } from "react";

/**
 * Outlines for the two category menus. The equipment is in copper and the
 * supporting car or rack in graphite. The neighbouring link names the product.
 */
type IconProps = { className?: string };

function Outline({ className, children }: IconProps & { children: ReactNode }) {
	return (
		<svg
			xmlns="http://www.w3.org/2000/svg"
			viewBox="0 0 40 32"
			fill="none"
			stroke="currentColor"
			strokeWidth={1.8}
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
			className={className}
		>
			{children}
		</svg>
	);
}

export function RoofRackIcon(props: IconProps) {
	return (
		<Outline {...props}>
			<g className="text-text-secondary">
				<path d="M5 26v-5l4-9q1-2 4-2h14q3 0 4 2l4 9v5M3 16h3l2 3h24l2-3h3" />
				<path d="M9 23l4 1m18-1-4 1m-10 1h6" />
			</g>
			<path d="M5 5h30M9 10V6h4v4m14 0V6h4v4" strokeWidth="2.2" />
		</Outline>
	);
}

export function RoofBoxIcon(props: IconProps) {
	return (
		<Outline {...props}>
			<path className="text-text-secondary" d="M3 26l3-7h17q5 0 12 7h2M16 19l1 7m-8 0h19M11 19v-3m13 3v-3" />
			<path className="fill-surface-accent" d="M4 10Q5 6 10 6h9q10 0 17 6l-3 3H7Z" />
			<path d="M5 11h29" />
		</Outline>
	);
}

export function BikeIcon(props: IconProps) {
	return (
		<Outline {...props}>
			<g className="text-text-secondary">
				<circle cx="9" cy="18" r="6" />
				<circle cx="31" cy="18" r="6" />
				<path d="M4 27h32M14 27v2m12-2v2" />
			</g>
			<path d="M9 18l7-9 4 9H9m11 0 7-10-11 1-1-3m-3 0h5m14 12L26 4h5" />
		</Outline>
	);
}

export function SkiIcon(props: IconProps) {
	return (
		<Outline {...props}>
			<path className="text-text-secondary" d="M5 22h30m-25 0v5h4v-5m12 0v5h4v-5" />
			<path d="M4 12h26q5 0 7-5M4 18h26q5 0 7-5" strokeWidth="2.2" />
			<path d="M13 11V8h3m8 3V8h-2" />
		</Outline>
	);
}

export function ChainIcon(props: IconProps) {
	return (
		<Outline {...props}>
			<g className="text-text-secondary">
				<circle cx="20" cy="16" r="13" />
				<circle cx="20" cy="16" r="4" />
			</g>
			<path d="M20 7l7 3 2 6-2 6-7 3-7-3-2-6 2-6ZM20 7V3m0 22v4M7 16h4m18 0h4M10 7l3 3m14 12 3 3M10 25l3-3M27 10l3-3" />
		</Outline>
	);
}

export function FridgeIcon(props: IconProps) {
	return (
		<Outline {...props}>
			<path className="text-text-secondary" d="M6 10l1 15q0 2 2 2h22q2 0 2-2l1-15M3 13v5h3m28 0h3v-5" />
			<rect x="4" y="5" width="32" height="5" rx="2" className="fill-surface-accent" />
			<path d="M20 14v9m-4-7 8 5m-8 0 8-5" />
		</Outline>
	);
}

export function TowBarIcon(props: IconProps) {
	return (
		<Outline {...props}>
			<path className="text-text-secondary" d="M5 6h30v6H5zm4 3h2m18 0h2" />
			<path d="M20 12v11q0 4 4 4h4v-4" strokeWidth="3" />
			<circle cx="28" cy="20" r="3" />
		</Outline>
	);
}

export function RoofTentIcon(props: IconProps) {
	return (
		<Outline {...props}>
			<path className="text-text-secondary" d="M4 28l2-7h13q4 0 9 7M14 21l1 7m-6-7v-4m11 4v-4" />
			<path d="M4 17h31L24 4H12Zm16 0 4-13M7 17l5-7 5 7m10 0 5 11m0-11 5 11m-8-7h4m-2 4h4" />
		</Outline>
	);
}

export const CATEGORY_ICONS: Record<string, (props: IconProps) => ReactElement> = {
	roofRacks: RoofRackIcon,
	roofBoxes: RoofBoxIcon,
	bikeCarriers: BikeIcon,
	skiCarriers: SkiIcon,
	roofTents: RoofTentIcon,
	carFridges: FridgeIcon,
	snowChains: ChainIcon,
	towBars: TowBarIcon,
};

export function CategoryIcon({ categoryKey, className }: IconProps & { categoryKey: string }) {
	const Icon = CATEGORY_ICONS[categoryKey] ?? RoofRackIcon;
	return <Icon className={className} />;
}
