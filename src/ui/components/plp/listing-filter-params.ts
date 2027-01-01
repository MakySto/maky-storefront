import { SPEC_FILTER_PARAMS } from "@/lib/fitment/vehicle-spec-filters";
import { parseBrandParam } from "@/lib/listing/facet-params";

// Only refinements belong to the filter panel. Keep the vehicle, tyres and sorting.
const FILTER_KEYS = [
	"brand",
	"volume",
	"price",
	"rating",
	"categories",
	"colors",
	"sizes",
	...SPEC_FILTER_PARAMS,
];

export type FilterEdit =
	| { type: "clear" }
	| { type: "brand"; slug: string }
	| { type: "set"; key: string; value: string | null };

/** A phone can accumulate edits in a local draft before committing one navigation. */
export function editListingFilters(query: string, edit: FilterEdit): string {
	const params = new URLSearchParams(query);
	if (edit.type === "clear") {
		for (const key of FILTER_KEYS) params.delete(key);
	} else if (edit.type === "brand") {
		const brands = parseBrandParam(params.get("brand"));
		const next = brands.includes(edit.slug)
			? brands.filter((slug) => slug !== edit.slug)
			: parseBrandParam([...brands, edit.slug].join(","));
		if (next.length) params.set("brand", next.join(","));
		else params.delete("brand");
	} else if (FILTER_KEYS.includes(edit.key)) {
		if (edit.value) params.set(edit.key, edit.value);
		else params.delete(edit.key);
	}
	return params.toString();
}

/** A cursor is tied to the previous result. Discard it only when applying new filters. */
export function applyListingFilters(query: string): string {
	const params = new URLSearchParams(query);
	params.delete("cursor");
	params.delete("direction");
	return params.toString();
}
