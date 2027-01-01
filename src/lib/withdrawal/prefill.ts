import { normalizeWithdrawalPhone } from "./validate";

export interface WithdrawalPrefill {
	readonly name: string;
	readonly email: string;
	readonly phone: string | null;
}

interface PrefillAddress {
	readonly id?: string | null;
	readonly phone?: string | null;
}

interface PrefillUser {
	readonly firstName: string;
	readonly lastName: string;
	readonly email: string;
	readonly addresses?: readonly (PrefillAddress | null)[] | null;
	readonly defaultBillingAddress?: { readonly id: string } | null;
	readonly defaultShippingAddress?: { readonly id: string } | null;
}

/**
 * A phone to offer as a default, from data the account profile already carries.
 *
 * The default billing address wins, then the shipping one, then any address that has a
 * number at all. Anything the wire contract would refuse is dropped rather than offered:
 * prefilling a value the server will reject would hand the customer an error they did not
 * cause, on a field they never filled in.
 */
function prefillPhone(user: PrefillUser): string | null {
	const addresses = user.addresses ?? [];
	const withId = (id: string | undefined) =>
		id ? addresses.find((address) => address?.id === id) : undefined;

	const candidates = [
		withId(user.defaultBillingAddress?.id),
		withId(user.defaultShippingAddress?.id),
		...addresses,
	];

	for (const candidate of candidates) {
		const normalized = normalizeWithdrawalPhone(candidate?.phone);
		if (normalized.ok && normalized.value) return normalized.value;
	}
	return null;
}

/** The contact a signed-in customer starts with. Every value stays editable. */
export function withdrawalPrefill(user: PrefillUser): WithdrawalPrefill {
	return {
		name: [user.firstName, user.lastName].filter(Boolean).join(" ").trim(),
		email: user.email,
		phone: prefillPhone(user),
	};
}
