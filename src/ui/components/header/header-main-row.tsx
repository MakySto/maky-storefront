import { getLocaleFromChannel } from "@/config/locale";
import { Suspense } from "react";
import { Logo } from "@/ui/components/logo";
import { HeaderSearch } from "./header-search";
import { HeaderActions } from "./header-actions";
import { MobileMenu } from "@/ui/components/nav/components/mobile-menu";
import { HeaderMenuNav } from "./header-menu-nav";
import { ActiveVehicleLauncher } from "@/ui/components/vehicle/active-vehicle-launcher";

function SearchSkeleton() {
	return <div className="bg-surface-secondary h-12 w-full max-w-3xl animate-pulse rounded-md" />;
}

export async function HeaderMainRow({ channel }: { channel: string }) {
	return (
		// On narrow screens the outside touch targets extend into the gutter.
		// Keep the full wordmark between the 44px menu and account actions.
		<div className="-mx-2 flex h-16 items-center gap-1 min-[400px]:gap-2 sm:mx-0 sm:gap-4 lg:h-[4.5rem] lg:gap-7 xl:gap-10">
			{/* Mobile: hamburger */}
			<div className="shrink-0 lg:hidden">
				<Suspense fallback={<div className="size-11" />}>
					<MobileMenu>
						<Suspense fallback={<SearchSkeleton />}>
							<HeaderSearch channel={channel} />
						</Suspense>
						{/* The saved car in full, which the 44px button beside the search cannot
						    spell out, with the way to change it. Nothing without a garage. */}
						<Suspense>
							<ActiveVehicleLauncher variant="inline" className="w-full justify-start" />
						</Suspense>
						<Suspense>
							<HeaderMenuNav channel={channel} />
						</Suspense>
					</MobileMenu>
				</Suspense>
			</div>

			{/* Logo */}
			<Logo locale={getLocaleFromChannel(channel)} />

			{/* Search — desktop only, dominant center */}
			<div className="hidden min-w-0 flex-1 justify-center lg:flex">
				<Suspense fallback={<SearchSkeleton />}>
					<HeaderSearch channel={channel} />
				</Suspense>
			</div>

			{/* Actions: account, wishlist, cart */}
			<div className="ml-auto shrink-0 lg:ml-0">
				<Suspense>
					<HeaderActions channel={channel} />
				</Suspense>
			</div>
		</div>
	);
}
