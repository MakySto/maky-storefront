import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { MessageCircle } from "lucide-react";
import { marketHref, REVERSE_MAP } from "@/lib/channel-map";
import { isContactFormServable } from "@/lib/contact/servable";
import { Logo } from "@/ui/components/shared/logo";
import { getReplyCopy } from "./copy";
import { ReplyForm } from "./reply-form";

type Props = { params: Promise<{ channel: string }> };

export async function generateMetadata({ params }: Props) {
	const { channel } = await params;
	return { title: `${getReplyCopy(channel).heading} | MAKY.STORE` };
}

export default function ReplyPage({ params }: Props) {
	return (
		<main className="mx-auto max-w-2xl px-4 py-8 sm:px-8 sm:py-16">
			<Logo className="mb-6" />
			<Suspense fallback={<div className="bg-surface-card h-96 animate-pulse rounded-lg" />}>
				<ReplyGate params={params} />
			</Suspense>
		</main>
	);
}

async function ReplyGate({ params }: Props) {
	const { channel } = await params;
	if (!REVERSE_MAP[channel]) notFound();
	await connection();
	const copy = getReplyCopy(channel);
	return (
		<>
			<section className="bg-surface-card border-border-subtle rounded-lg border p-5 shadow-sm sm:p-8">
				<div className="text-copper-600 mb-5 flex items-center gap-2 text-sm font-semibold">
					<MessageCircle aria-hidden size={19} />
					{copy.support}
				</div>
				<h1 className="mb-3 text-2xl font-semibold tracking-tight sm:text-3xl">{copy.heading}</h1>
				<noscript>{copy.noJs}</noscript>
				<ReplyForm copy={copy} channel={channel} enabled={isContactFormServable(REVERSE_MAP[channel])} />
			</section>
			<a
				href={marketHref(channel, "/kontakt")}
				className="text-text-secondary focus-visible:ring-focus-ring mt-6 inline-block text-sm font-medium underline underline-offset-4 focus-visible:ring-2"
			>
				{copy.contact}
			</a>
		</>
	);
}
