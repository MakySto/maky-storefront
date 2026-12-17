"use client";

import { type ReactNode, useState, createContext, useContext } from "react";
import { Menu } from "lucide-react";
import { useTranslations } from "next-intl";
import { Logo } from "../../shared/logo";
import {
	Sheet,
	SheetContent,
	SheetHeader,
	SheetTitle,
	SheetTrigger,
	SheetCloseButton,
} from "@/ui/components/ui/sheet";

// Context to allow children to close the menu
const MobileMenuContext = createContext<{ close: () => void } | null>(null);

export const useMobileMenuClose = () => {
	const context = useContext(MobileMenuContext);
	return context?.close ?? (() => {});
};

type Props = {
	children: ReactNode;
};

export const MobileMenu = ({ children }: Props) => {
	const t = useTranslations("account");
	const [isOpen, setIsOpen] = useState(false);

	const close = () => setIsOpen(false);

	return (
		<Sheet open={isOpen} onOpenChange={setIsOpen}>
			<SheetTrigger asChild>
				<button
					type="button"
					className="bg-surface-primary text-text-primary hover:bg-surface-muted hover:text-brand focus-visible:ring-ring flex size-11 items-center justify-center rounded-sm transition-colors focus-visible:ring-2 focus-visible:outline-hidden lg:hidden"
					aria-label={t("openMenu")}
				>
					<Menu className="size-[1.375rem]" aria-hidden />
				</button>
			</SheetTrigger>
			<SheetContent
				side="left"
				aria-describedby={undefined}
				onEscapeKeyDown={(event) => {
					// Radix listens in capture. Let the search input close its list first.
					if (
						event.target instanceof Element &&
						event.target.matches('[role="combobox"][aria-expanded="true"]')
					) {
						event.preventDefault();
					}
				}}
				className="bg-surface-card flex h-dvh w-full flex-col gap-0 p-0 pt-[env(safe-area-inset-top)] sm:max-w-sm"
			>
				<SheetTitle className="sr-only">{t("primaryNavigation")}</SheetTitle>
				<SheetHeader className="min-h-16 shrink-0 justify-between px-4">
					<Logo />
					<SheetCloseButton className="bg-surface-primary text-text-primary hover:text-brand flex size-11 shrink-0 items-center justify-center rounded-sm opacity-100" />
				</SheetHeader>
				<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
					<MobileMenuContext.Provider value={{ close }}>
						{/* A <div>, not the <ul> it was: the children are a search form and a <nav>
						    with its own list, and a <ul> may only hold <li>. */}
						<div
							className="flex min-w-0 flex-col gap-6 px-4 pt-1 pb-[calc(1.5rem+env(safe-area-inset-bottom))]"
							id="mobile-menu"
							onClick={(e) => {
								// Close menu when a link is clicked
								if ((e.target as HTMLElement).closest("a")) {
									close();
								}
							}}
						>
							{children}
						</div>
					</MobileMenuContext.Provider>
				</div>
			</SheetContent>
		</Sheet>
	);
};
