"use client";

import { useId, useRef, useState } from "react";
import { ImagePlus, X } from "lucide-react";
import { removePhoto } from "@/lib/reviews/actions/ratings";
import { type Door } from "@/lib/reviews/actor";
import { filled, type ReviewsCopy } from "@/lib/reviews/copy";
import { LIMITS, type DraftPhoto } from "@/lib/reviews/draft";
import { failureText } from "@/lib/reviews/failure-text";
import { type Result } from "@/lib/reviews/result";
import { buttonLook } from "./kit";
import { LARGEST_PHOTO, shrunk } from "./shrink-photo";

/**
 * Up to five photos. Each is stored privately the moment it is chosen and waits for a check; it belongs to one
 * rating of one person, and until that rating is sent nobody else can reach it.
 */
export function PhotoPicker({
	channel,
	door,
	uploadHref,
	target,
	photos,
	onChange,
	copy: { form, errors },
}: {
	channel: string;
	door: Door;
	uploadHref: string;
	/** What the photos belong to: a rating being written, or one already given. */
	target: { readonly choice: string } | { readonly id: string };
	photos: readonly DraftPhoto[];
	onChange: (change: (photos: readonly DraftPhoto[]) => readonly DraftPhoto[]) => void;
	copy: Pick<ReviewsCopy, "form" | "errors">;
}) {
	const id = useId();
	const input = useRef<HTMLInputElement>(null);
	const [rights, setRights] = useState(photos.length > 0);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	async function add(files: File[]) {
		setError(null);
		const free = LIMITS.photos - photos.length;
		if (files.length > free) setError(errors.photoCount);
		setBusy(true);
		for (const file of files.slice(0, free)) {
			const photo = await shrunk(file);
			if (photo.size > LARGEST_PHOTO) {
				setError(errors.photoSize);
				continue;
			}
			const body = new FormData();
			body.set("photo", photo, "photo");
			body.set("rights", "yes");
			for (const [key, value] of Object.entries(target)) body.set(key, value);
			if (door.as === "account") body.set("order", door.order ?? "");
			let result: Result<{ id: string; preview: string }> | null = null;
			try {
				const response = await fetch(uploadHref, { method: "POST", body });
				result = (await response.json()) as Result<{ id: string; preview: string }>;
			} catch {
				// No connection. The photo is still on the phone and can be chosen again.
			}
			if (result?.ok) {
				const { id: added, preview } = result.value;
				onChange((current) => [...current, { id: added, preview }]);
			} else {
				setError(result && result.code !== "UNAVAILABLE" ? failureText(result, errors) : errors.photoFailed);
			}
		}
		setBusy(false);
		if (input.current) input.current.value = "";
	}

	function remove(photo: DraftPhoto) {
		onChange((current) => current.filter(({ id: each }) => each !== photo.id));
		input.current?.focus();
		// Best effort: a photo that no rating names is deleted by the CMS anyway.
		void removePhoto(channel, door, photo.id).catch(() => null);
	}

	return (
		<fieldset className="min-w-0">
			<legend className="text-text-primary text-sm font-semibold">{form.photos}</legend>
			<p id={`${id}-hint`} className="text-text-secondary mt-1 text-sm">
				{form.photosHint}
			</p>
			<label className="mt-2 flex min-h-11 cursor-pointer items-center gap-3 text-sm">
				<input
					type="checkbox"
					checked={rights}
					onChange={(event) => setRights(event.target.checked)}
					className="accent-primary size-5 shrink-0"
				/>
				{form.photoRights}
			</label>
			{photos.length > 0 && (
				<ul className="mt-2 flex flex-wrap gap-3">
					{photos.map((photo, index) => (
						<li key={photo.id} className="relative">
							{photo.preview ? (
								// eslint-disable-next-line @next/next/no-img-element -- a data address of the author's own photo
								<img
									src={photo.preview}
									alt={filled(form.photoName, { position: index + 1 })}
									className="border-border-subtle size-24 rounded-xs border object-cover"
								/>
							) : (
								<span className="border-border-subtle bg-surface-muted text-text-secondary grid size-24 place-items-center rounded-xs border p-2 text-center text-xs">
									{filled(form.photoName, { position: index + 1 })}
								</span>
							)}
							<button
								type="button"
								onClick={() => remove(photo)}
								aria-label={filled(form.photoRemove, { position: index + 1 })}
								className="bg-surface-card border-border-default focus-visible:ring-ring hover:text-status-danger absolute -top-2 -right-2 grid size-11 place-items-center rounded-full border shadow-xs focus-visible:ring-2 focus-visible:outline-hidden"
							>
								<X className="size-5" aria-hidden />
							</button>
						</li>
					))}
				</ul>
			)}
			{photos.length < LIMITS.photos && (
				<label
					className={buttonLook(
						"plain",
						rights && !busy
							? "has-focus-visible:ring-ring mt-3 cursor-pointer has-focus-visible:ring-2"
							: "mt-3 cursor-not-allowed opacity-60",
					)}
				>
					<ImagePlus className="size-5" aria-hidden />
					{busy ? form.photoUploading : form.photoAdd}
					<input
						ref={input}
						type="file"
						accept="image/jpeg,image/png,image/webp"
						multiple
						disabled={!rights || busy}
						aria-describedby={`${id}-hint`}
						onChange={(event) => void add([...(event.target.files ?? [])])}
						className="sr-only"
					/>
				</label>
			)}
			<p role="alert" className="text-status-danger mt-2 text-sm font-medium empty:hidden">
				{error}
			</p>
		</fieldset>
	);
}
