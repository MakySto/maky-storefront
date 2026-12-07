"use client";

import { useEffect, type MouseEvent, type ReactNode } from "react";

import {
	ecommercePayload,
	pushEcommerceEvent,
	type EcommerceItem,
	type EcommercePayload,
} from "@/lib/analytics/ecommerce";

/** Which list a grid is, as the list events name it: a stable id and a readable name. */
export interface ItemList {
	id: string;
	name: string;
}

interface Card {
	id: string;
	analytics?: EcommerceItem | null;
}

/** The `view_item_list` payload of the cards a grid shows, in their order; null when none can be named. */
export function itemListPayload(cards: ReadonlyArray<Card>, list: ItemList): EcommercePayload | null {
	const listFields = { item_list_id: list.id, item_list_name: list.name };
	return ecommercePayload(
		cards.map((card) => (card.analytics ? { ...card.analytics, ...listFields } : null)),
		null,
		listFields,
	);
}

/** The `select_item` payload of one card of the list, with the position it has in the list. */
export function selectItemPayload(
	cards: ReadonlyArray<Card>,
	productId: string,
	list: ItemList,
): EcommercePayload | null {
	const shown = itemListPayload(cards, list);
	const position = cards.filter((card) => card.analytics).findIndex((card) => card.id === productId);
	const item = position >= 0 ? shown?.items[position] : undefined;
	return item ? { item_list_id: list.id, item_list_name: list.name, items: [item] } : null;
}

/**
 * The list events of one product grid (`lib/analytics/ecommerce.ts`): `view_item_list` with the cards it shows, and
 * `select_item` when a link of a card is clicked (its photo or its name, not its add-to-cart button, which sends
 * `add_to_cart`). Wraps the grid without a box of its own (`display: contents`), so the layout is the grid's.
 *
 * Sent again when the grid shows other products (another page, another filter), not on a re-render of the same ones.
 */
export function ItemListMeasurement({
	cards,
	list,
	children,
}: {
	cards: ReadonlyArray<Card>;
	list: ItemList;
	children: ReactNode;
}) {
	const shownKey = `${list.id}|${cards.map((card) => card.id).join(",")}`;

	useEffect(() => {
		pushEcommerceEvent("view_item_list", itemListPayload(cards, list));
		// Once per list of products shown.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [shownKey]);

	const onClickCapture = (event: MouseEvent<HTMLDivElement>) => {
		const target = event.target as Element | null;
		const link = target?.closest?.("a[href]");
		const card = link?.closest("[data-product-id]");
		const productId = card?.getAttribute("data-product-id");
		if (!card || !productId || !event.currentTarget.contains(card)) return;
		pushEcommerceEvent("select_item", selectItemPayload(cards, productId, list));
	};

	return (
		<div className="contents" onClickCapture={onClickCapture}>
			{children}
		</div>
	);
}
