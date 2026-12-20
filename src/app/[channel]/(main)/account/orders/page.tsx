import { ReloadAccount } from "@/ui/components/account/reload-account";
import { AccountUnavailable } from "@/ui/components/account/account-unavailable";
import { getLocaleFromChannel } from "@/config/locale";
import { getTranslations } from "next-intl/server";
import { CurrentUserOrdersPaginatedDocument } from "@/gql/graphql";
import { storefrontSession } from "@/lib/auth/storefront-session";
import { executeAuthenticatedGraphQL } from "@/lib/graphql";
import { OrderRow } from "@/ui/components/account/order-row";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";
import { Button } from "@/ui/components/ui/button";
import { accountRoutes } from "@/ui/components/account/routes";
import { accountReadOptions } from "../account-read";

const ORDERS_PER_PAGE = 10;

type Props = {
	// The market segment is in the route; the page needs it because money is formatted in the
	// market's locale, not the store default.
	params: Promise<{ channel: string }>;
	searchParams: Promise<{ after?: string }>;
};

export default async function AccountOrdersPage({ params, searchParams }: Props) {
	if ((await storefrontSession()) !== "active") return <ReloadAccount />;
	const { channel } = await params;
	const { after } = await searchParams;
	const locale = getLocaleFromChannel(channel);
	const [t, tCommon] = await Promise.all([
		getTranslations({ locale, namespace: "account" }),
		getTranslations({ locale, namespace: "common" }),
	]);

	const result = await executeAuthenticatedGraphQL(CurrentUserOrdersPaginatedDocument, {
		variables: {
			first: ORDERS_PER_PAGE,
			after: after || null,
		},
		...accountReadOptions(),
	});

	const connection = result.ok ? result.data.me?.orders : null;
	if (!connection || !Array.isArray(connection.edges)) {
		return <AccountUnavailable reason="orders" />;
	}

	const { edges: orders, pageInfo, totalCount } = connection;

	return (
		<div className="space-y-6">
			<div>
				<h1 className="text-2xl font-semibold tracking-tight">{t("menu.orders")}</h1>
				{totalCount != null && (
					<p className="text-muted-foreground mt-1 text-sm">{t("orders.count", { count: totalCount })}</p>
				)}
			</div>

			{orders.length === 0 ? (
				<div className="rounded-lg border border-dashed p-8 text-center">
					<p className="text-muted-foreground">{t("orders.empty")}</p>
				</div>
			) : (
				<>
					<div className="space-y-2">
						{orders.map(({ node: order }) => (
							<OrderRow key={order.id} order={order} locale={locale} />
						))}
					</div>

					{pageInfo?.hasNextPage && pageInfo.endCursor && (
						<div className="flex justify-center pt-2">
							<LinkWithChannel href={`${accountRoutes.orders}?after=${pageInfo.endCursor}`}>
								<Button variant="outline-solid">{tCommon("loadMore")}</Button>
							</LinkWithChannel>
						</div>
					)}
				</>
			)}
		</div>
	);
}
