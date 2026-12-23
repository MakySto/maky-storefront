import { type ReactNode } from "react";

/** A labelled field whose hint and error belong to it for a screen reader too. */
export function Field({
	label,
	hint,
	error,
	id,
	children,
}: {
	label: string;
	hint?: string;
	error?: string;
	id: string;
	children: (props: {
		id: string;
		"aria-describedby": string | undefined;
		"aria-invalid": true | undefined;
	}) => ReactNode;
}) {
	const described = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ");
	return (
		<div>
			<label htmlFor={id} className="text-text-primary mb-1.5 block text-sm font-semibold">
				{label}
			</label>
			{children({
				id,
				"aria-describedby": described || undefined,
				"aria-invalid": error ? true : undefined,
			})}
			{error && (
				<p id={`${id}-error`} className="text-status-danger mt-1.5 text-sm font-medium">
					{error}
				</p>
			)}
			{hint && (
				<p id={`${id}-hint`} className="text-text-secondary mt-1.5 text-sm">
					{hint}
				</p>
			)}
		</div>
	);
}
