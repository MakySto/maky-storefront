import { CatalogueFallback } from "@/ui/components/shared/catalogue-fallback";

/** Match the real media ratio and purchase column during both hard and soft navigation. */
export default function ProductPageSkeleton() {
	return (
		<CatalogueFallback destination="product">
			<div
				aria-hidden="true"
				className="animate-skeleton-delayed bg-background flex min-h-screen flex-col opacity-0"
			>
				<div className="max-w-page mx-auto w-full flex-1 px-4 pt-4 pb-16 sm:px-6 sm:pt-6 lg:px-8 lg:pt-8">
					<div className="bg-secondary mb-6 hidden h-4 w-64 animate-pulse rounded sm:block" />
					<div className="grid grid-cols-1 gap-3 sm:gap-5 lg:grid-cols-[minmax(0,1.16fr)_minmax(0,1fr)] lg:gap-8 xl:gap-12">
						<div className="bg-secondary aspect-[3/2] animate-pulse rounded-lg sm:aspect-video lg:aspect-[4/3]" />
						<div className="flex flex-col gap-4">
							<div className="bg-secondary h-8 w-3/4 animate-pulse rounded" />
							<div className="bg-secondary h-6 w-24 animate-pulse rounded" />
							<div className="mt-4 space-y-3">
								<div className="bg-secondary h-10 w-full animate-pulse rounded" />
								<div className="bg-secondary h-10 w-full animate-pulse rounded" />
							</div>
							<div className="bg-secondary mt-4 h-12 w-full animate-pulse rounded" />
						</div>
					</div>
				</div>
			</div>
		</CatalogueFallback>
	);
}
