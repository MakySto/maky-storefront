"use client";

import Link from "next/link";
import { ShieldCheck, Check } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { Logo } from "@/ui/components/shared/logo";
import { getCheckoutSteps } from "./flow";

interface CheckoutHeaderProps {
	step?: number;
	onStepClick?: (step: number) => void;
	isShippingRequired?: boolean;
	/**
	 * The home of the market the customer is buying in (`marketHref(channel)`). Without it the logo leads to
	 * `/`, which redirects to the default market: a German customer landed in the Slovak shop.
	 */
	homeHref?: string;
	/**
	 * A payment is in progress: no step and no logo leads away, whatever `onStepClick` says. Leaving here is
	 * how an order got changed while the bank was still confirming the old one.
	 */
	locked?: boolean;
}

export function CheckoutHeader({
	step,
	onStepClick,
	isShippingRequired = true,
	homeHref = "/",
	locked = false,
}: CheckoutHeaderProps) {
	const t = useTranslations("checkout");
	const steps = getCheckoutSteps(isShippingRequired).filter((entry) => entry.id !== "CONFIRMATION");

	return (
		<header className="bg-card border-border @container/checkout border-b">
			<div className="mx-auto grid max-w-7xl grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-4 sm:px-6 lg:grid-cols-[1fr_auto_1fr] lg:px-8 @max-[18rem]/checkout:flex @max-[18rem]/checkout:flex-col">
				<div className="flex min-w-0 items-center py-3 lg:py-4">
					{locked ? (
						<span data-testid="checkout-logo-locked" className="flex min-h-11 items-center">
							<Logo />
						</span>
					) : (
						<Link
							href={homeHref}
							className="focus-visible:ring-ring flex min-h-11 items-center rounded-sm focus-visible:ring-2"
						>
							<Logo />
						</Link>
					)}
					{process.env.NEXT_PUBLIC_STAGING_TEST_MODE === "true" && (
						<span className="bg-status-warning-bg text-status-warning ml-1 rounded px-1 text-[10px] font-bold">
							TEST
						</span>
					)}
				</div>
				{step !== undefined && (
					<nav
						className="border-border-subtle col-span-2 row-start-2 min-w-0 border-t pt-1.5 pb-1.5 lg:col-span-1 lg:col-start-2 lg:row-start-1 lg:border-0 @max-[18rem]/checkout:order-last @max-[18rem]/checkout:w-full"
						aria-label={t("steps.navAria")}
					>
						{step <= steps.length && (
							<span className="sr-only">
								{t("steps.progress", { current: step, stepCount: steps.length })}
							</span>
						)}
						<ol className="flex items-center justify-between gap-1 min-[370px]:gap-2 sm:gap-4 @max-[18rem]/checkout:flex-col @max-[18rem]/checkout:items-stretch">
							{steps.map(({ index, labelKey }) => {
								const done = step > index;
								const current = step === index;
								const previous = done && !locked && onStepClick;
								const content = (
									<>
										<span
											aria-hidden
											className={cn(
												"grid size-5 shrink-0 place-items-center rounded-full text-[0.6875rem] font-bold min-[370px]:size-6 sm:size-7 sm:text-sm",
												done
													? "bg-status-success-bg text-status-success"
													: current
														? "bg-brand text-brand-text"
														: "border-border bg-background text-muted-foreground border",
											)}
										>
											{done ? <Check className="size-3.5 sm:size-4" strokeWidth={2.75} /> : index}
										</span>
										<span>{t(`steps.${labelKey}`)}</span>
									</>
								);
								const item = cn(
									"inline-flex min-h-11 @max-[18rem]/checkout:min-h-[48px] items-center gap-1 rounded-sm text-left text-xs leading-tight [overflow-wrap:anywhere] min-[370px]:gap-1.5 min-[390px]:text-[0.8125rem] sm:gap-2 sm:text-sm",
									current
										? "text-brand font-bold"
										: done
											? "text-status-success font-semibold"
											: "text-muted-foreground font-medium",
								);
								return (
									<li
										key={index}
										aria-current={current ? "step" : undefined}
										className={cn(
											"flex min-w-0 items-center gap-1 min-[370px]:gap-2 sm:gap-4",
											index !== steps.length && "grow",
										)}
									>
										{previous ? (
											<button
												type="button"
												className={cn(
													item,
													"focus-visible:ring-ring underline-offset-4 hover:underline focus-visible:ring-2",
												)}
												onClick={() => onStepClick(index)}
											>
												{content}
											</button>
										) : (
											<span className={item}>{content}</span>
										)}
										{index !== steps.length && (
											<span
												aria-hidden
												className={cn(
													"h-px min-w-1 grow sm:min-w-10 lg:w-14 @max-[18rem]/checkout:hidden",
													done ? "bg-cta/40" : "bg-border",
												)}
											/>
										)}
									</li>
								);
							})}
						</ol>
					</nav>
				)}
				<div className="text-status-success flex max-w-[42vw] items-center gap-1.5 justify-self-end text-xs font-semibold wrap-anywhere sm:gap-2 sm:text-sm @max-[18rem]/checkout:max-w-full @max-[18rem]/checkout:pb-2">
					<ShieldCheck className="size-4 shrink-0 sm:size-5" aria-hidden />
					{t("common.securePurchase")}
				</div>
			</div>
		</header>
	);
}
