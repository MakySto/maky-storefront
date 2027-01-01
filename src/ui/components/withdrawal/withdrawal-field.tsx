import { type ReactNode } from "react";

export const inputBase =
	"border-border-default bg-surface-card text-text-primary focus-visible:ring-focus-ring min-h-11 w-full rounded-md border px-3 py-2 text-base focus-visible:ring-2 focus-visible:outline-none sm:text-sm";
export const invalidRing = "border-status-danger";
export const buttonSecondary =
	"border-border-default bg-surface-card text-text-primary hover:bg-surface-muted focus-visible:ring-focus-ring inline-flex min-h-11 items-center justify-center gap-2 rounded-md border px-4 text-sm font-medium focus-visible:ring-2 focus-visible:outline-none disabled:opacity-50";

/** A label that stays, a hint, and an error tied to the control by `aria-describedby`. */
export function Field({
	id,
	label,
	hint,
	error,
	required,
	children,
}: {
	id: string;
	label: string;
	hint?: ReactNode;
	error?: string;
	required?: boolean;
	children: (describedBy: string | undefined, invalid: boolean) => ReactNode;
}) {
	const hintId = `${id}-hint`;
	const errorId = `${id}-error`;
	const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(" ") || undefined;

	return (
		<div className="space-y-1.5">
			{/* Persistent label, never a placeholder standing in for one. */}
			<label htmlFor={id} className="text-text-primary block text-sm font-medium">
				{label}
				{required ? (
					<span className="text-status-danger ml-0.5" aria-hidden="true">
						*
					</span>
				) : (
					<span className="text-text-tertiary ml-1 font-normal">(nepovinné)</span>
				)}
			</label>
			{hint ? (
				<p id={hintId} className="text-text-tertiary text-xs">
					{hint}
				</p>
			) : null}
			{children(describedBy, Boolean(error))}
			{error ? (
				<p id={errorId} className="text-status-danger text-xs font-medium">
					{error}
				</p>
			) : null}
		</div>
	);
}
