import { CONTACT_TOPICS, type ContactSubmission, type ContactTopic } from "@/lib/forms/contact-contract";
import { publicProductCode } from "@/lib/product-code";

export const CONTACT_FIELDS = ["topic", "product", "order", "message", "name", "email", "phone"] as const;
export type ContactField = (typeof CONTACT_FIELDS)[number];

export const CONTACT_FIELD_LIMITS = {
	name: 120,
	email: 254,
	phone: 40,
	order: 64,
	message: 5000,
	product: 512,
} as const;

export interface ContactInput {
	readonly name: string;
	readonly email: string;
	readonly phone: string;
	readonly topic: string;
	readonly order: string;
	readonly message: string;
	readonly product?: string;
	readonly variant?: string;
}

export interface ContactValid {
	readonly name: string;
	readonly email: string;
	readonly phone: string | null;
	readonly topic: ContactTopic;
	readonly order: string | null;
	readonly message: string;
	readonly product?: ContactSubmission["product"];
}

export type ContactErrors = Partial<Record<ContactField, string>>;

export const showsOrder = (topic: string) =>
	["orderStatus", "shipping", "returns", "complaint", "payment", "other"].includes(topic);

// Match Payload's validation before making the signed request.
const EMAIL =
	/^(?!.*\.\.)[\w!#$%&'*+/=?^`{|}~-](?:[\w!#$%&'*+/=?^`{|}~.-]*[\w!#$%&'*+/=?^`{|}~-])?@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}$/i;
const MULTILINE = /[\p{Cc}\u2028\u2029]/u;
const SLUG = /^[a-z0-9][a-z0-9_-]{0,199}$/;

// Keep only the public slug. No tracking parameters or private URL fragments.
export function productSlug(value: string, market: string): string | null {
	if (MULTILINE.test(value)) return null;
	if (SLUG.test(value)) return value;
	try {
		const url = new URL(value);
		if (url.origin !== "https://maky.store" || url.username || url.password) return null;
		const [, prefix, slug, ...rest] = url.pathname.replace(/\/$/, "").split("/");
		return prefix === market.toLowerCase() && slug && !rest.length && SLUG.test(slug) ? slug : null;
	} catch {
		return null;
	}
}

export function validateContact(
	input: ContactInput,
	market = "",
): { ok: true; value: ContactValid } | { ok: false; errors: ContactErrors; focus: ContactField } {
	const errors: ContactErrors = {};
	const name = input.name.trim();
	const email = input.email.trim().toLowerCase();
	const phone = input.phone.trim();
	const order = input.order.trim();
	const message = input.message.trim();
	const product = input.product?.trim() ?? "";
	const slug = product ? productSlug(product, market) : null;

	if (!name) errors.name = "name:required";
	else if (name.length > CONTACT_FIELD_LIMITS.name) errors.name = "name:tooLong";
	else if (MULTILINE.test(name)) errors.name = "singleLine";

	if (!email) errors.email = "email:required";
	else if (email.length > CONTACT_FIELD_LIMITS.email) errors.email = "email:tooLong";
	else if (!EMAIL.test(email)) errors.email = "email:invalid";

	if (phone.length > CONTACT_FIELD_LIMITS.phone) errors.phone = "phone:tooLong";
	else if (MULTILINE.test(phone)) errors.phone = "singleLine";

	if (!input.topic) errors.topic = "topic:required";
	else if (!(CONTACT_TOPICS as readonly string[]).includes(input.topic)) errors.topic = "topic:invalid";

	if (order.length > CONTACT_FIELD_LIMITS.order) errors.order = "order:tooLong";
	else if (MULTILINE.test(order)) errors.order = "singleLine";

	if (input.topic === "productAdvice" && product) {
		if (product.length > CONTACT_FIELD_LIMITS.product) errors.product = "product:tooLong";
		else if (!slug) errors.product = "product:invalid";
	}

	if (!message) errors.message = "message:required";
	else if (message.length > CONTACT_FIELD_LIMITS.message) errors.message = "message:tooLong";
	// Match the contact mail renderer. Tabs and line breaks are allowed.
	else if (/[^\P{Cc}\t\n\r]/u.test(message)) errors.message = "message:invalid";

	const focus = CONTACT_FIELDS.find((field) => errors[field]);
	if (focus) return { ok: false, errors, focus };

	return {
		ok: true,
		value: {
			name,
			email,
			phone: phone || null,
			topic: input.topic as ContactTopic,
			order: showsOrder(input.topic) && order ? order : null,
			...(input.topic === "productAdvice" && slug
				? { product: { slug, variant: publicProductCode({ name: input.variant }) } }
				: {}),
			message,
		},
	};
}
