"use client";

import { useState } from "react";
import Link from "next/link";
import { leaveAccess } from "@/lib/reviews/actions/access";
import { currentPurchase } from "@/lib/reviews/actions/ratings";
import { type Purchase } from "@/lib/reviews/contract/types.generated";
import { type ReviewsCopy } from "@/lib/reviews/copy";
import { AccessRequest } from "./access-request";
import { buttonLook, noteLook, TEXT_BUTTON } from "./kit";
import { OpenLink } from "./open-link";
import { type OwnCopy } from "./own-rating";
import { RatingDesk, type DeskStart } from "./rating-desk";
import { useLinkToken } from "./use-link-token";

export type GuestCopy = OwnCopy & Pick<ReviewsCopy, "access">;

const GUEST = { as: "guest" } as const;

/** The line and the stars the link was written for; the line is already decoded (`lib/reviews/link-fragment`). */
function startOf(link: { line: string | null; stars: number | null }): DeskStart {
	return { line: link.line, stars: link.stars };
}

/**
 * The page of a guest. It knows three states: a link that was just opened and waits for a press of a button, an
 * open order, and nobody yet. Which order it is comes only from the session behind the link.
 */
export function GuestRating({
	channel,
	purchase: known,
	may,
	unavailable,
	hrefs,
	signedIn,
	copy,
}: {
	channel: string;
	/** The order of the session that is already open in this browser. */
	purchase: Purchase | null;
	/** What is taken now: any new rating, one of a guest, a change of one already given. */
	may: { readonly write: boolean; readonly guests: boolean; readonly edit: boolean };
	/** An order is open here, but it could not be read just now. */
	unavailable: boolean;
	hrefs: {
		readonly self: string;
		readonly upload: string;
		readonly home: string;
		readonly contact: string;
		readonly signIn: string;
		readonly account: string;
	};
	signedIn: boolean;
	copy: GuestCopy;
}) {
	const { access, errors } = copy;
	const [taken, forget] = useLinkToken("review");
	// A link that cannot be read is a new wrong link: it is told so, and it does not fall back to what is open here.
	const link = taken?.status === "ok" ? taken : null;
	const [opened, setOpened] = useState<{ purchase: Purchase; start: DeskStart } | null>(null);
	const [chosen, setState] = useState<"idle" | "invalid" | "left">("idle");
	const state = taken?.status === "invalid" ? "invalid" : chosen;
	const [failed, setFailed] = useState(false);

	if (link && !opened && state !== "invalid") {
		return (
			<OpenLink
				channel={channel}
				purpose="review"
				token={link.token}
				words={{
					title: access.openTitle,
					text: access.openHint,
					open: access.open,
					opening: access.opening,
					failed: access.failed,
				}}
				failed={failed}
				onOpened={async () => {
					const read = await currentPurchase(channel, GUEST).catch(() => null);
					if (!read?.ok) return setFailed(true);
					setOpened({ purchase: read.value, start: startOf(link) });
				}}
				onInvalid={() => {
					forget();
					setState("invalid");
				}}
			/>
		);
	}

	const purchase = opened?.purchase ?? known;
	if (purchase && state === "idle") {
		return (
			<>
				<RatingDesk
					key={purchase.order.id}
					channel={channel}
					door={GUEST}
					initial={purchase}
					start={opened?.start ?? { line: null, stars: null }}
					editable={may.edit}
					hrefs={{ ...hrefs, mine: null }}
					copy={copy}
					reconnect={
						// A new tab: this one keeps what is written, and the new link opens the order for both.
						<a href={hrefs.self} target="_blank" rel="noopener" className={buttonLook("plain")}>
							{errors.newLink}
						</a>
					}
				/>
				<button
					type="button"
					onClick={() => {
						setState("left");
						setOpened(null);
						forget();
						void leaveAccess(channel, "review").catch(() => null);
					}}
					className={`${TEXT_BUTTON} text-text-secondary mt-8`}
				>
					{access.leave}
				</button>
			</>
		);
	}

	return (
		<div className="space-y-6">
			{unavailable && state === "idle" && (
				<p role="alert" className={noteLook("warn")}>
					{copy.account.unavailable}
				</p>
			)}
			{state === "left" && (
				<p role="status" className={noteLook("good")}>
					{access.left}
				</p>
			)}
			{state === "invalid" && (
				<div role="alert" className={noteLook("warn")}>
					<p className="font-semibold">{access.invalidTitle}</p>
					<p>{access.invalid}</p>
				</div>
			)}
			<AccessRequest
				channel={channel}
				taken={may.guests ? "all" : may.write ? "signed-in" : "none"}
				copy={{ access, errors }}
			/>
			<div className="border-border-subtle border-t pt-6">
				<h2 className="text-text-primary font-semibold">{access.account}</h2>
				<p className="text-text-secondary mt-1 text-sm">{signedIn ? access.signedIn : access.accountHint}</p>
				<Link href={signedIn ? hrefs.account : hrefs.signIn} className={buttonLook("plain", "mt-3")}>
					{signedIn ? access.toAccount : access.signIn}
				</Link>
			</div>
		</div>
	);
}
