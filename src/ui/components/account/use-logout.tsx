"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { LogOut } from "lucide-react";
import { logoutToHome } from "@/lib/auth/session-navigation";
import { Button } from "@/ui/components/ui/button";

// The account navigation and header can both start the same action before React disables a button.
let signingOut = false;

export function useLogout(channel: string) {
	const triggerRef = useRef<HTMLButtonElement>(null);
	const [pending, setPending] = useState(false);
	const [failed, setFailed] = useState(false);

	async function signOut() {
		if (signingOut) return;
		signingOut = true;
		setPending(true);
		try {
			await logoutToHome(channel);
		} catch {
			// A lost response cannot tell us whether the cookies were cleared.
			setFailed(true);
		} finally {
			signingOut = false;
			setPending(false);
		}
	}

	function dismiss() {
		setFailed(false);
		// The menu item disappears and the account button may have lost focus while disabled.
		// Restore only on an explicit dialog close, never when a successful logout navigates away.
		triggerRef.current?.focus();
	}

	// The menu closes immediately on activation. Keep recovery outside its disappearing items.
	return {
		triggerRef,
		signOut,
		pending,
		errorDialog: failed && <LogoutError pending={pending} retry={signOut} dismiss={dismiss} />,
	};
}

function LogoutError({
	pending,
	retry,
	dismiss,
}: {
	pending: boolean;
	retry: () => void;
	dismiss: () => void;
}) {
	const t = useTranslations("account.session");
	const common = useTranslations("common");
	const title = useId();
	const hint = useId();
	const ref = useRef<HTMLDialogElement>(null);

	useLayoutEffect(() => {
		const dialog = ref.current;
		if (dialog && !dialog.open) dialog.showModal();
	}, []);

	return (
		<dialog
			ref={ref}
			role="alertdialog"
			aria-labelledby={title}
			aria-describedby={hint}
			onClose={dismiss}
			className="bg-surface-card text-text-primary backdrop:bg-overlay border-border-subtle fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-sm rounded-2xl border p-6 text-start shadow-xl"
		>
			<LogOut aria-hidden className="text-brand mb-4 size-6" />
			<h2 id={title} className="text-lg leading-snug font-semibold tracking-tight">
				{t("logoutFailed")}
			</h2>
			<p id={hint} className="text-muted-foreground mt-2 text-sm leading-relaxed">
				{t("hint")}
			</p>
			<div className="mt-5 flex flex-wrap gap-2">
				{/* Native disabled drops keyboard focus on a failed retry. Keep it where the user left it. */}
				<Button
					type="button"
					className="min-h-11 aria-disabled:cursor-wait aria-disabled:opacity-50"
					aria-disabled={pending}
					onClick={pending ? undefined : retry}
				>
					{pending ? common("loading") : t("retry")}
				</Button>
				<Button type="button" className="min-h-11" variant="ghost" onClick={() => ref.current?.close()}>
					{common("close")}
				</Button>
			</div>
		</dialog>
	);
}
