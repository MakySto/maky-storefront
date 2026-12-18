/** Match the checkout columns while the session loads, before locale and shipping needs are known. */
export const CheckoutSkeleton = () => (
	<div className="animate-skeleton-delayed bg-background min-h-screen opacity-0" aria-hidden>
		<div className="border-border bg-card h-28 border-b lg:h-20" />
		<div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
			<div className="bg-muted mb-6 h-9 w-48 rounded-sm" />
			<div className="grid grid-cols-1 items-start gap-4 motion-safe:animate-pulse sm:gap-6 lg:grid-cols-[minmax(0,1fr)_37%] xl:gap-8">
				<div className="border-border bg-card h-16 rounded-lg border lg:col-start-2 lg:row-start-1 lg:h-96" />
				<div className="border-border bg-card space-y-6 rounded-lg border p-5 sm:p-8 lg:col-start-1 lg:row-start-1">
					<div className="bg-muted h-6 w-40 rounded-sm" />
					<div className="bg-muted h-12 rounded-sm" />
					<div className="bg-muted h-5 w-3/4 rounded-sm" />
					<div className="bg-muted h-5 w-2/3 rounded-sm" />
					<div className="border-border border-t pt-6">
						<div className="bg-muted h-6 w-44 rounded-sm" />
					</div>
					{[0, 1, 2].map((n) => (
						<div key={n} className="bg-muted h-12 rounded-sm" />
					))}
				</div>
			</div>
		</div>
	</div>
);
