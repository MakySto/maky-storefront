import { type ReactNode } from "react";

/** What the customer can do without this form. Always reachable, also while the form works. */
export interface NoticeLinks {
	readonly email: string;
	readonly postalAddress: string;
	readonly modelFormHref: string;
	readonly complaintHref: string;
	readonly privacyHref: string;
}

/** Green is the main action of the shop. There is one on every step. */
export const primaryButton =
	"bg-action-secondary text-action-secondary-text hover:bg-action-secondary-hover focus-visible:ring-focus-ring inline-flex min-h-12 w-full items-center justify-center rounded-md px-6 py-2.5 text-center text-base font-semibold focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none disabled:opacity-60 motion-safe:transition-colors sm:w-auto";
export const textLink =
	"text-text-link hover:text-text-link-hover focus-visible:ring-focus-ring underline focus-visible:ring-2 focus-visible:outline-none";
export const textButton = `${textLink} inline-flex min-h-11 items-center rounded-md px-1 text-sm`;

const DATE = new Intl.DateTimeFormat("sk-SK", { dateStyle: "long", timeZone: "Europe/Bratislava" });
const MOMENT = new Intl.DateTimeFormat("sk-SK", {
	dateStyle: "long",
	timeStyle: "short",
	timeZone: "Europe/Bratislava",
});
const formatted = (format: Intl.DateTimeFormat, iso: string): string => {
	const date = new Date(iso);
	return Number.isNaN(date.getTime()) ? "" : format.format(date);
};
export const noticeDate = (iso: string): string => formatted(DATE, iso);
export const noticeMoment = (iso: string): string => formatted(MOMENT, iso);

export function Notice({
	tone = "warning",
	title,
	children,
}: {
	tone?: "info" | "warning";
	title: string;
	children?: ReactNode;
}) {
	return (
		<div
			className={`text-text-primary space-y-2 rounded-md border p-4 text-sm ${
				tone === "warning"
					? "border-status-warning bg-status-warning-bg"
					: "border-border-default bg-surface-muted"
			}`}
		>
			<p className="font-semibold">{title}</p>
			{children}
		</div>
	);
}

export function Alternatives({ links, lead }: { links: NoticeLinks; lead: string }) {
	return (
		<p>
			{lead}{" "}
			<a className={`${textLink} break-all`} href={`mailto:${links.email}`}>
				{links.email}
			</a>{" "}
			alebo poštou na adresu {links.postalAddress}. Môžete použiť aj{" "}
			<a className={textLink} href={links.modelFormHref} target="_blank" rel="noopener">
				vzorový formulár na vytlačenie
			</a>
			.
		</p>
	);
}

export const STEPS = [
	{ id: "udaje", title: "Objednávka" },
	{ id: "vyber", title: "Výber" },
	{ id: "kontrola", title: "Kontrola" },
] as const;
export type StepId = (typeof STEPS)[number]["id"];

export function Progress({ current }: { current: StepId }) {
	const index = STEPS.findIndex((step) => step.id === current);
	return (
		<nav aria-label="Postup odstúpenia">
			<p className="text-text-secondary text-sm font-medium sm:hidden" aria-hidden="true">
				Krok {index + 1} z {STEPS.length}: {STEPS[index]!.title}
			</p>
			<ol className="flex gap-2 max-sm:mt-2 sm:gap-6">
				{STEPS.map((step, position) => (
					<li
						key={step.id}
						aria-current={position === index ? "step" : undefined}
						className={`flex-1 border-t-4 pt-2 text-sm ${
							position <= index ? "border-brand" : "border-border-default"
						} ${position === index ? "text-text-primary font-semibold" : "text-text-secondary"}`}
					>
						<span className="max-sm:sr-only">
							{position + 1}. {step.title}
						</span>
					</li>
				))}
			</ol>
		</nav>
	);
}

export interface SummaryItem {
	readonly key: string;
	readonly name: string;
	readonly quantity: string;
}

/** What the notice will say so far, in the words it will use. */
export function Summary({
	order,
	orderedOn,
	scope,
	items,
	next,
}: {
	order: string;
	orderedOn: string | null;
	scope: string;
	items: readonly SummaryItem[];
	next: string;
}) {
	return (
		<section
			aria-label="Súhrn odstúpenia"
			className="border-border-default bg-surface-muted rounded-md border p-4 text-sm @3xl:sticky @3xl:top-24"
		>
			<h4 className="text-text-primary font-semibold">Súhrn</h4>
			<dl className="mt-3 space-y-3">
				<div>
					<dt className="text-text-secondary">Nákup</dt>
					<dd className="text-text-primary font-medium break-words">
						{order || "Zatiaľ neuvedený"}
						{orderedOn ? <span className="text-text-secondary font-normal"> z {orderedOn}</span> : null}
					</dd>
				</div>
				<div>
					<dt className="text-text-secondary">Rozsah</dt>
					<dd className="text-text-primary font-medium">{scope || "Zatiaľ nevybraný"}</dd>
					{items.length > 0 ? (
						<dd>
							<ul className="mt-1 max-h-72 space-y-1 overflow-y-auto" data-testid="summary-items">
								{items.map((item) => (
									<li key={item.key} className="text-text-primary break-words">
										{item.quantity || "?"} × {item.name || "tovar bez názvu"}
									</li>
								))}
							</ul>
						</dd>
					) : null}
				</div>
				<div>
					<dt className="text-text-secondary">Ďalší krok</dt>
					<dd className="text-text-primary">{next}</dd>
				</div>
			</dl>
		</section>
	);
}
