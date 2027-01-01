import { type WithdrawalCase } from "@/lib/withdrawal/case/case";
import { noticeDate } from "../notice/notice-parts";

/** What the page says about a case. Each sentence needs a fact from the CMS; none of them guesses. */

export const caseMoney = (amountMinor: number, currency: string): string =>
	new Intl.NumberFormat("sk-SK", { style: "currency", currency }).format(amountMinor / 100);

/** No sum is not a zero, and it is not a promise either. */
export const AMOUNT_UNKNOWN = "Sumu preveríme podľa vašej objednávky a prijatých platieb.";

const pieces = (item: WithdrawalCase) => item.goods.lines.some((line) => line.received > 0);

export function caseStatusText(item: WithdrawalCase): string {
	switch (item.status) {
		case "goodsReceived":
			return "Tovar sme prijali";
		case "refundPending":
			return "Pripravujeme vrátenie platby";
		case "refunded":
			// Only a payment with a proof is called returned.
			return item.payments.length > 0 ? "Platbu sme vrátili" : "Prípad sme vybavili";
		case "rejected":
			return "Odstúpeniu sme nevyhoveli";
		case "closed":
			return "Prípad je uzavretý";
		default:
			if (item.next === "waitForCheck") return "Tovar sme prijali";
			if (pieces(item)) return "Časť tovaru sme prijali";
			if (item.pickup.state === "booked") return "Zvoz je objednaný";
			return item.goods.dispatchedOn ? "Tovar je na ceste k nám" : "Oznámenie sme prijali";
	}
}

/** `collectFrom` and `collectTo` are days; one day is said once. */
export const collectDays = (from: string, to: string): string =>
	from === to ? noticeDate(from) : `${noticeDate(from)} až ${noticeDate(to)}`;

export function nextStepText(item: WithdrawalCase): string {
	const { booking, quote } = item.pickup;
	switch (item.next) {
		case "answerQuote":
			return `Pozrite si ponuku zvozu a odpovedzte na ňu do ${noticeDate(quote!.validUntil)}.`;
		case "contact":
			return "Ak s tým nesúhlasíte alebo vám chýba dôvod, napíšte nám.";
		case "handOver":
			return `Pripravte zabalený tovar. Dopravca ${booking!.carrier} ho vyzdvihne ${noticeDate(
				booking!.collectOn,
			)}.`;
		case "nothing":
			return "Nemusíte robiť nič.";
		case "sendGoods":
			return item.returnBy
				? `${pieces(item) ? "Zvyšný tovar" : "Tovar"} odošlite najneskôr ${noticeDate(
						item.returnBy,
					)}. Na schválenie nečakajte.`
				: "Tovar odošlite najneskôr do 14 dní od odstúpenia. Na schválenie nečakajte.";
		case "waitForBooking":
			return "Zvoz ešte nie je objednaný. Keď ho dopravca potvrdí, pošleme vám deň vyzdvihnutia.";
		case "waitForCheck":
			return "Nemusíte robiť nič. Tovar kontrolujeme.";
		case "waitForGoods":
			return "Nemusíte robiť nič. Dôkaz o odoslaní máme a na balík čakáme.";
		case "waitForRefund":
			return "Nemusíte robiť nič. Keď platbu odošleme, uvidíte tu jej sumu a deň.";
	}
}

/** `0` pieces in the notice means that the customer did not say how many. */
export const receivedText = ({ quantity, received }: WithdrawalCase["goods"]["lines"][number]): string =>
	quantity > 0 ? `prijaté ${received} z ${quantity}` : `prijaté ${received}`;
