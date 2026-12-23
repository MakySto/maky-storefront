/**
 * Where a customer follows a parcel.
 *
 * Saleor keeps one text per shipment and no carrier. The shop ships with Slovenská pošta and FedEx, whose
 * numbers cannot be mistaken for each other: the post prints the international postal form (two letters, nine
 * digits, `SK`), FedEx twelve digits. A number of any other form is shown without a link, because a link to the
 * wrong carrier would tell the customer that the parcel does not exist.
 */
export interface TrackingInfo {
	/** The number to print; null when the shipment carries a whole address instead of a number. */
	readonly number: string | null;
	readonly url: string | null;
}

const SLOVAK_POST = /^[A-Z]{2}\d{9}SK$/;
const FEDEX = /^\d{12}$/;

export function trackingInfo(value: string | null | undefined): TrackingInfo | null {
	const text = value?.trim();
	if (!text) return null;
	if (/^https:\/\/\S+$/i.test(text)) return { number: null, url: text };

	const code = text.replace(/[\s-]/g, "").toUpperCase();
	if (SLOVAK_POST.test(code)) return { number: text, url: `https://tandt.posta.sk/zasielky/${code}` };
	if (FEDEX.test(code)) return { number: text, url: `https://www.fedex.com/fedextrack/?trknbr=${code}` };
	return { number: text, url: null };
}
