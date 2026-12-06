import type { HeroSceneKey } from "@/config/storefront-imagery";

/**
 * The snow-chain season of the homepage: 1 November to 31 March, by the UTC calendar.
 *
 * It is the period of the winter-equipment rules of the markets that sell the chains: the French
 * mountain law asks for chains or socks in the car from 1 November to 31 March, Austria and Italy from
 * November into April, and Slovakia and Czechia whenever the road is white. Inside it the homepage shows
 * the winter band (`WinterChainsBand`) and, where no roof box is sold, the winter hero.
 *
 * Pure: the caller hands in the time (`chainSeasonNow` reads the clock inside a cache entry).
 */
export function isChainSeason(now: Date): boolean {
	const month = now.getUTCMonth();
	return month >= 10 || month <= 2;
}

/**
 * Which configured hero photo a market gets. What the photo shows has to be something the market
 * sells, so the choice follows the market's own shelves (`offers`, the same answer the tiles and the
 * menu use):
 *
 * 1. the roof box, where the boxes are sold (Slovakia), as before;
 * 2. in the chain season, the SUV in the snow, where the chains are sold;
 * 3. the roof rack on its studio ground, where the racks are sold;
 * 4. none — the hero's own ground.
 *
 * A Payload hero the owner published for the market still wins over all of these (`heroImage`).
 */
export function heroSceneFor(
	offers: (categorySlug: string) => boolean,
	inChainSeason: boolean,
): HeroSceneKey | null {
	if (offers("stresne-boxy")) return "roofBox";
	if (inChainSeason && offers("snehove-retaze")) return "winter";
	if (offers("stresne-nosice")) return "roofRack";
	return null;
}
