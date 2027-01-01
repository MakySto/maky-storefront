"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { type PublicReview } from "@/lib/reviews/contract/types.generated";
import { filled, type ReviewsCopy } from "@/lib/reviews/copy";
import { photoSrc } from "@/lib/reviews/routes";
import { Dialog } from "./dialog";
import { buttonLook } from "./kit";

export function PhotoViewer({
	photos,
	start,
	copy,
	onClose,
}: {
	photos: PublicReview["photos"];
	start: number;
	copy: ReviewsCopy["list"];
	onClose: () => void;
}) {
	const [index, setIndex] = useState(start);
	const photo = photos[index]!;
	const label = filled(copy.photo, { position: index + 1 });
	const move = (step: number) => setIndex((current) => (current + step + photos.length) % photos.length);
	return (
		<Dialog title={label} closeLabel={copy.close} onClose={onClose} wide>
			<div
				onKeyDown={(event) => {
					if (event.key === "ArrowRight") move(1);
					if (event.key === "ArrowLeft") move(-1);
				}}
			>
				{/* eslint-disable-next-line @next/next/no-img-element -- see ReviewEntry */}
				<img
					src={photoSrc(photo.id)}
					alt={photo.alt ?? label}
					width={photo.width}
					height={photo.height}
					className="mx-auto h-auto max-h-[70dvh] w-auto max-w-full rounded-xs"
				/>
				{photos.length > 1 && (
					<div className="mt-4 flex items-center justify-center gap-3">
						<button
							type="button"
							onClick={() => move(-1)}
							aria-label={copy.previous}
							className={buttonLook("plain", "px-3")}
						>
							<ChevronLeft className="size-5" aria-hidden />
						</button>
						<span className="text-text-secondary text-sm tabular-nums">
							{index + 1} / {photos.length}
						</span>
						<button
							type="button"
							onClick={() => move(1)}
							aria-label={copy.next}
							className={buttonLook("plain", "px-3")}
						>
							<ChevronRight className="size-5" aria-hidden />
						</button>
					</div>
				)}
			</div>
		</Dialog>
	);
}
