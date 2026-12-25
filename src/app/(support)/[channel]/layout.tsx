import "../../globals.css";
import { GeistSans } from "geist/font/sans";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { getLocaleFromChannel } from "@/config/locale";
import { SALEOR_SLUGS } from "@/lib/channel-map";

// A reply always opens a new document from email. Wait for the market
// before emitting <html lang> on this route, even in development.
export const instant = false;

export const metadata: Metadata = {
	robots: { index: false, follow: true },
	referrer: "no-referrer",
};

export async function generateStaticParams() {
	return Array.from(SALEOR_SLUGS, (channel) => ({ channel }));
}

// A separate root also forces a fresh document for client-side navigations. No
// tag manager, third-party scripts or beacons may observe a private reply link.
export default async function SupportLayout({
	children,
	params,
}: {
	children: ReactNode;
	params: Promise<{ channel: string }>;
}) {
	const { channel } = await params;
	return (
		<html lang={getLocaleFromChannel(channel)} className={GeistSans.variable}>
			<body className="bg-surface-secondary text-text-primary min-h-dvh font-sans">{children}</body>
		</html>
	);
}
