import Link from "next/link";
import { ArrowRight, RotateCcw, ShoppingBag } from "lucide-react";
import { marketHref } from "@/lib/channel-map";

type Props =
	| { failed: true; retry: string; message: string; channel: string; onRetry?: () => void }
	| {
			failed: false;
			title: string;
			message: string;
			channel: string;
			start: string;
			onNavigate?: () => void;
	  };

/** A failed request is never an empty cart. Retrying reloads the current page, including in the drawer. */
export function CartNotice(props: Props) {
	const Icon = props.failed ? RotateCcw : ShoppingBag;
	const retryClass =
		"border-border-default hover:bg-surface-muted mt-5 min-h-11 rounded-sm border px-5 py-2 text-sm font-semibold";
	return (
		<div className="flex min-h-80 flex-col items-center justify-center px-5 py-10 text-center">
			<div className="bg-surface-muted text-brand mb-5 grid size-16 place-items-center rounded-full">
				<Icon className="size-8" strokeWidth={1.7} aria-hidden />
			</div>
			{props.failed ? (
				<>
					<p role="status" className="text-text-secondary max-w-sm text-base leading-relaxed">
						{props.message}
					</p>
					{props.onRetry ? (
						<button type="button" onClick={props.onRetry} className={retryClass}>
							{props.retry}
						</button>
					) : (
						<a className={retryClass} href={marketHref(props.channel, "/cart")}>
							{props.retry}
						</a>
					)}
				</>
			) : (
				<>
					<h2 className="text-xl font-bold tracking-tight text-balance">{props.title}</h2>
					<p className="text-text-secondary mt-2 max-w-sm text-sm leading-relaxed">{props.message}</p>
					<Link
						href={marketHref(props.channel, "/products")}
						onClick={props.onNavigate}
						className="bg-cta text-cta-text hover:bg-cta-hover focus-visible:ring-cta mt-6 inline-flex min-h-12 items-center justify-center gap-3 rounded-sm px-6 py-3 font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-offset-2"
					>
						{props.start}
						<ArrowRight className="size-5 shrink-0" aria-hidden />
					</Link>
				</>
			)}
		</div>
	);
}
