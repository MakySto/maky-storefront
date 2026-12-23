"use client";

import { useState } from "react";
import { Star } from "lucide-react";
import { counted, type ReviewsCopy } from "@/lib/reviews/copy";
import { cn } from "@/lib/utils";

/**
 * One to five as a group of radio buttons, so arrows, Tab and a screen reader work the way they do everywhere
 * else. Nothing is chosen for the customer. The words under the stars say what the choice means.
 */
export function StarInput({
	name,
	legend,
	hideLegend = false,
	value,
	onChange,
	copy: { stars, form, locale },
	error,
	size = "large",
}: {
	name: string;
	legend: string;
	hideLegend?: boolean;
	value: number | null;
	/** `null` only where the rating is optional and the customer takes it back. */
	onChange: (stars: number | null) => void;
	copy: Pick<ReviewsCopy, "stars" | "form" | "locale">;
	error?: string;
	size?: "large" | "small";
}) {
	const [over, setOver] = useState<number | null>(null);
	const lit = over ?? value ?? 0;
	const word = lit ? stars.scale[lit - 1] : null;
	return (
		<fieldset aria-describedby={error ? `${name}-error` : undefined} aria-invalid={error ? true : undefined}>
			<legend className={cn(hideLegend ? "sr-only" : "text-text-primary font-semibold")}>{legend}</legend>
			<div className="flex flex-wrap items-center gap-x-3">
				<div className="-ml-1.5 flex" onPointerLeave={() => setOver(null)}>
					{[1, 2, 3, 4, 5].map((stars_) => (
						<label
							key={stars_}
							onPointerEnter={(event) => event.pointerType === "mouse" && setOver(stars_)}
							className={cn(
								"has-focus-visible:ring-ring grid cursor-pointer place-items-center rounded-xs has-focus-visible:ring-2",
								size === "large" ? "size-12" : "size-11",
							)}
						>
							<input
								type="radio"
								name={name}
								value={stars_}
								checked={value === stars_}
								onChange={() => onChange(stars_)}
								className="sr-only"
							/>
							<Star
								aria-hidden
								className={cn(
									size === "large" ? "size-9" : "size-6",
									"transition-colors",
									stars_ <= lit ? "text-status-success fill-current" : "text-border-strong",
								)}
							/>
							<span className="sr-only">
								{counted(stars.names, stars_, locale)}, {stars.scale[stars_ - 1]}
							</span>
						</label>
					))}
				</div>
				<span aria-hidden className="text-text-secondary text-sm">
					{word ?? (size === "large" ? stars.choose : null)}
				</span>
				{value !== null && (
					<button
						type="button"
						onClick={() => onChange(null)}
						className="text-text-secondary hover:text-brand focus-visible:ring-ring min-h-11 rounded-xs text-sm underline underline-offset-4 focus-visible:ring-2 focus-visible:outline-hidden"
					>
						{form.clear}
						<span className="sr-only">: {legend}</span>
					</button>
				)}
			</div>
			{error && (
				<p id={`${name}-error`} className="text-status-danger text-sm font-medium">
					{error}
				</p>
			)}
		</fieldset>
	);
}
