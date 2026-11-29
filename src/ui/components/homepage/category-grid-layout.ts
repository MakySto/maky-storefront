/**
 * How the homepage category tiles fill their row, by how many this market sells.
 *
 * The grid used to be three to a row on a tablet and six (seven with the snow chains) on a desktop
 * whatever the count, so a market with four shelves showed four tiles over two thirds of the row
 * and an empty third, and one with two showed two small tiles at the left (DE, IT and the others,
 * 2026-11-28). Every count now fills its rows: four stand in one desktop row and two by two below
 * that, two share the row, five, six and seven stand in one row on a wide desktop as before.
 *
 * With three tiles or fewer a desktop tile is wider than it is tall, so a 7:8 portrait tile would
 * be twice the height of the hero's text block; there it turns landscape.
 */
export type TileLayout = {
	/** Classes for the `<ul>`, on top of the base grid. */
	readonly grid: string;
	/** Classes for each tile's link, on top of its base. */
	readonly tile: string;
	/** The `sizes` of a tile's photo, so a wide tile is not sent a thumbnail. */
	readonly sizes: string;
	/** Seven to a row: the name steps down a size so a long one stays inside its tile. */
	readonly crowded: boolean;
};

const PHONE = "46vw";

export function tileLayout(count: number): TileLayout {
	if (count <= 2) {
		return {
			grid: "grid-cols-2",
			tile: "aspect-[7/8] md:aspect-[16/9]",
			sizes: `(min-width: 768px) 50vw, ${PHONE}`,
			crowded: false,
		};
	}
	if (count === 3) {
		return {
			grid: "grid-cols-2 md:grid-cols-3",
			tile: "aspect-[7/8] lg:aspect-[4/3]",
			sizes: `(min-width: 768px) 33vw, ${PHONE}`,
			crowded: false,
		};
	}
	if (count === 4) {
		return {
			grid: "grid-cols-2 lg:grid-cols-4",
			tile: "aspect-[7/8]",
			sizes: `(min-width: 1024px) 25vw, ${PHONE}`,
			crowded: false,
		};
	}
	return {
		grid: cn5to7(count),
		tile: "aspect-[7/8]",
		sizes: `(min-width: 1280px) ${count === 5 ? 270 : 224}px, (min-width: 768px) 31vw, ${PHONE}`,
		crowded: count > 6,
	};
}

function cn5to7(count: number): string {
	if (count === 5) return "grid-cols-2 md:grid-cols-3 xl:grid-cols-5";
	if (count === 6) return "grid-cols-2 md:grid-cols-3 xl:grid-cols-6";
	return "grid-cols-2 md:grid-cols-3 xl:grid-cols-7";
}
