"use client";

import { useId } from "react";
import { ImageOff, Minus, Plus } from "lucide-react";
import { type OwnedOrderLine } from "@/lib/withdrawal/account-orders";
import { WITHDRAWAL_LIMITS } from "@/lib/withdrawal/contract";
import {
	maxQuantity,
	stepQuantity,
	toggleLine,
	type LineSelection,
	type ManualRow,
	type ManualRowProblem,
} from "@/lib/withdrawal/selection";
import { ResilientProductImage } from "@/ui/components/ui/resilient-product-image";
import { buttonSecondary, Field, inputBase, invalidRing } from "./withdrawal-field";

/**
 * The two ways to say which goods: lines of a verified order, or rows typed by hand.
 *
 * Neither control ever corrects what was entered. The quantity is a text field with a numeric
 * keyboard rather than `type="number"`, because the latter reports "1,5" as an empty value and
 * the customer would be shown an error about something they did not type.
 */

const stepButton =
	"text-text-primary hover:bg-surface-muted focus-visible:ring-focus-ring inline-flex h-11 w-11 shrink-0 items-center justify-center focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset disabled:opacity-40";

function QuantityInput({
	id,
	label,
	value,
	max,
	invalid,
	describedBy,
	onChange,
}: {
	id: string;
	label: string;
	value: string;
	max: number;
	invalid: boolean;
	describedBy?: string;
	onChange: (value: string) => void;
}) {
	return (
		<div
			className={`bg-surface-card inline-flex h-[46px] items-center overflow-hidden rounded-md border ${
				invalid ? "border-status-danger" : "border-border-default"
			}`}
		>
			<button
				type="button"
				className={stepButton}
				onClick={() => onChange(stepQuantity(value, -1, max))}
				disabled={value === "1"}
				aria-label={`Znížiť počet: ${label}`}
			>
				<Minus className="h-4 w-4" aria-hidden />
			</button>
			<input
				id={id}
				type="text"
				inputMode="numeric"
				autoComplete="off"
				maxLength={6}
				value={value}
				onChange={(event) => onChange(event.target.value)}
				aria-label={`Počet kusov: ${label}`}
				aria-invalid={invalid || undefined}
				aria-describedby={describedBy}
				data-quantity=""
				className="text-text-primary focus-visible:ring-focus-ring h-11 w-12 border-0 bg-transparent px-1 text-center text-base font-medium tabular-nums focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset"
			/>
			<button
				type="button"
				className={stepButton}
				onClick={() => onChange(stepQuantity(value, 1, max))}
				disabled={value === String(max)}
				aria-label={`Zvýšiť počet: ${label}`}
			>
				<Plus className="h-4 w-4" aria-hidden />
			</button>
		</div>
	);
}

export function OrderLinePicker({
	lines,
	selection,
	problems,
	onChange,
}: {
	lines: readonly OwnedOrderLine[];
	selection: LineSelection;
	problems: Readonly<Record<string, string>>;
	onChange: (selection: LineSelection) => void;
}) {
	const baseId = useId();
	return (
		<ul className="space-y-3" data-testid="order-lines">
			{lines.map((line) => {
				const selected = line.id in selection;
				const max = maxQuantity(line);
				const problem = selected ? problems[line.id] : undefined;
				const checkboxId = `${baseId}-${line.id}`;
				const errorId = `${checkboxId}-error`;
				return (
					<li
						key={line.id}
						data-line={line.id}
						className={`bg-surface-card rounded-md border p-3 sm:p-4 ${
							selected ? "border-brand" : "border-border-default"
						}`}
					>
						<div className="flex flex-wrap items-center gap-x-4 gap-y-3">
							<label
								htmlFor={checkboxId}
								className="flex min-h-11 min-w-0 flex-1 basis-56 items-center gap-3"
							>
								<input
									id={checkboxId}
									type="checkbox"
									checked={selected}
									onChange={() => onChange(toggleLine(selection, line.id))}
									aria-label={line.productName}
									className="text-brand focus:ring-focus-ring h-5 w-5 shrink-0 rounded-xs"
								/>
								<span className="border-border-subtle bg-surface-muted text-text-tertiary flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xs border">
									{line.image ? (
										<ResilientProductImage
											src={line.image.url}
											alt=""
											width={112}
											height={112}
											className="h-full w-full object-contain"
										/>
									) : (
										<ImageOff className="h-5 w-5" aria-hidden />
									)}
								</span>
								<span className="min-w-0 break-words">
									<span className="text-text-primary block text-sm font-medium">{line.name}</span>
									{line.detail ? (
										<span className="text-text-secondary block text-sm">{line.detail}</span>
									) : null}
									<span className="text-text-tertiary block text-xs">Kúpené: {line.quantity} ks</span>
								</span>
							</label>
							{selected ? (
								<div className="flex items-center gap-3">
									<span className="text-text-secondary text-sm" aria-hidden="true">
										Vraciam
									</span>
									<QuantityInput
										id={`${checkboxId}-qty`}
										label={line.productName}
										value={selection[line.id] ?? ""}
										max={max}
										invalid={Boolean(problem)}
										describedBy={problem ? errorId : undefined}
										onChange={(quantity) => onChange({ ...selection, [line.id]: quantity })}
									/>
								</div>
							) : null}
						</div>
						{problem ? (
							<p id={errorId} className="text-status-danger mt-2 text-xs font-medium">
								{problem}
							</p>
						) : null}
					</li>
				);
			})}
		</ul>
	);
}

export function ManualItemRows({
	rows,
	problems,
	onChange,
	nextKey,
}: {
	rows: readonly ManualRow[];
	problems: Readonly<Record<string, ManualRowProblem>>;
	onChange: (rows: ManualRow[]) => void;
	nextKey: () => string;
}) {
	const baseId = useId();
	const update = (key: string, change: Partial<ManualRow>) =>
		onChange(rows.map((row) => (row.key === key ? { ...row, ...change } : row)));
	const full = rows.length >= WITHDRAWAL_LIMITS.items;

	return (
		<div className="space-y-4" data-testid="manual-items">
			<ul className="space-y-4">
				{rows.map((row, index) => {
					const problem = problems[row.key] ?? {};
					const id = (name: string) => `${baseId}-${name}-${row.key}`;
					return (
						<li
							key={row.key}
							className="border-border-default bg-surface-card space-y-3 rounded-md border p-3 sm:p-4"
						>
							<Field id={id("name")} label={`Tovar ${index + 1}`} required error={problem.productName}>
								{(describedBy, invalid) => (
									<input
										id={id("name")}
										type="text"
										autoComplete="off"
										value={row.productName}
										onChange={(event) => update(row.key, { productName: event.target.value })}
										aria-required="true"
										aria-invalid={invalid || undefined}
										aria-describedby={describedBy}
										className={`${inputBase} ${invalid ? invalidRing : ""}`}
									/>
								)}
							</Field>
							<div className="flex flex-wrap items-end gap-3">
								<div className="w-28">
									<Field id={id("qty")} label="Počet kusov" required error={problem.quantity}>
										{(describedBy, invalid) => (
											<input
												id={id("qty")}
												type="text"
												inputMode="numeric"
												autoComplete="off"
												value={row.quantity}
												onChange={(event) => update(row.key, { quantity: event.target.value })}
												aria-required="true"
												aria-invalid={invalid || undefined}
												aria-describedby={describedBy}
												className={`${inputBase} ${invalid ? invalidRing : ""}`}
											/>
										)}
									</Field>
								</div>
								<div className="min-w-40 flex-1">
									<Field id={id("sku")} label="Kód tovaru" error={problem.sku}>
										{(describedBy, invalid) => (
											<input
												id={id("sku")}
												type="text"
												autoComplete="off"
												value={row.sku}
												onChange={(event) => update(row.key, { sku: event.target.value })}
												aria-invalid={invalid || undefined}
												aria-describedby={describedBy}
												className={`${inputBase} ${invalid ? invalidRing : ""}`}
											/>
										)}
									</Field>
								</div>
								{rows.length > 1 ? (
									<button
										type="button"
										onClick={() => onChange(rows.filter((other) => other.key !== row.key))}
										className={buttonSecondary}
										aria-label={`Odstrániť tovar ${index + 1}`}
									>
										Odstrániť
									</button>
								) : null}
							</div>
						</li>
					);
				})}
			</ul>
			<button
				type="button"
				onClick={() => onChange([...rows, { key: nextKey(), productName: "", quantity: "1", sku: "" }])}
				disabled={full}
				className={buttonSecondary}
			>
				<Plus className="h-4 w-4" aria-hidden />
				Pridať ďalší tovar
			</button>
			{full ? (
				<p className="text-text-secondary text-sm">
					Naraz je možné uviesť najviac {WITHDRAWAL_LIMITS.items} položiek. Ďalšie nám pošlite e-mailom alebo
					v ďalšom oznámení.
				</p>
			) : null}
		</div>
	);
}
