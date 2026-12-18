"use client";

import { useEffect, useRef, type FC } from "react";
import { AlertCircle } from "lucide-react";
import { useTranslations } from "next-intl";

type PaymentErrorProps = {
	message?: string;
	kind?: "billing" | "order" | "payment" | "notice";
};

export const PaymentError: FC<PaymentErrorProps> = ({ message, kind = "payment" }) => {
	const t = useTranslations("checkout.payment");
	const alert = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (message) alert.current?.scrollIntoView?.({ block: "nearest" });
	}, [message, kind]);

	if (!message) {
		return null;
	}

	if (kind === "notice") {
		return (
			<div
				role="status"
				ref={alert}
				className="bg-status-warning-bg border-status-warning-border text-foreground scroll-my-4 rounded-lg border p-4 text-sm leading-relaxed wrap-anywhere"
			>
				{message}
			</div>
		);
	}

	const title =
		kind === "billing" ? t("billingSaveFailed") : kind === "order" ? t("orderFailed") : t("failed");
	return (
		<div
			role="alert"
			ref={alert}
			className="border-destructive/50 bg-destructive/10 flex scroll-my-4 items-start gap-3 rounded-lg border p-4"
		>
			<AlertCircle aria-hidden className="text-destructive h-5 w-5 flex-shrink-0" />
			<div className="min-w-0 wrap-anywhere">
				<p className="text-destructive font-semibold">{title}</p>
				{message !== title && <p className="text-foreground mt-1 text-sm leading-relaxed">{message}</p>}
			</div>
		</div>
	);
};
