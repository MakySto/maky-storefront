/**
 * A small shop that answers like Saleor, for trying ratings and questions end to end on one computer:
 *
 *   node scripts/sandbox/reviews/saleor.mjs      http://127.0.0.1:3191/graphql/
 *
 * It runs the real Saleor schema (the file `pnpm generate:offline` checks out), so a query the shop could not
 * answer fails here too. Every name, person and order in it is made up. What is not listed below is `null`
 * where the schema allows it, otherwise the emptiest value of its type.
 *
 * GET /state returns the data, POST /state replaces parts of it, so a test can cancel an order or change what a
 * set is made of. POST /place {checkout, number} turns a checkout into an order the way Saleor does, its public
 * metadata with it. There is no payment, only cash on delivery. It listens on loopback only and takes any password.
 */
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import {
	buildSchema,
	execute,
	getNamedType,
	getNullableType,
	isEnumType,
	isListType,
	isNonNullType,
} from "graphql";
import { parse } from "graphql";
import { validateLikeSaleor } from "../saleor-rules.mjs";

const PORT = Number(process.env.SALEOR_PORT ?? 3191);
const API = `http://127.0.0.1:${PORT}/graphql/`;
const cache = path.resolve(import.meta.dirname, "../../../node_modules/.cache/saleor-schema");
const file = readdirSync(cache).find((name) => /^schema-.*\.graphql$/.test(name));
if (!file) throw new Error("Run `pnpm generate:offline` first: it brings the schema.");
const schema = buildSchema(readFileSync(path.join(cache, file), "utf8"), { assumeValidSDL: true });

const id = (type, number) => Buffer.from(`${type}:${number}`).toString("base64");

export const barsDocument = ({ lengthMm = 1200, model = "P", revision = 1, source = "test-1" } = {}) =>
	JSON.stringify({
		version: 1,
		versions: [
			{
				source,
				validFrom: "2020-01-01T00:00:00Z",
				validTo: null,
				components: [
					{
						id: model,
						label: `DEMO ${model} ${lengthMm / 10} cm`,
						lengthMm,
						maker: "DEMO",
						quantity: 2,
						revision,
						role: "bars",
					},
					{ id: "feet", maker: "DEMO", quantity: 4, revision: 1, role: "feet" },
				],
			},
		],
	});

const description = JSON.stringify({
	blocks: [{ type: "paragraph", data: { text: "Skúšobný produkt. Údaje sú vymyslené." } }],
});

/** Changed by POST /state. */
const state = {
	products: [
		{
			number: 1,
			slug: "demo-nosic-skoda-octavia",
			name: "Strešný nosič DEMO na Škoda Octavia",
			category: 1,
			composition: barsDocument(),
		},
		{
			number: 2,
			slug: "demo-nosic-bmw-5",
			name: "Strešný nosič DEMO na BMW rad 5",
			category: 1,
			composition: barsDocument(),
		},
		{
			number: 3,
			slug: "demo-autochladnicka",
			name: "Autochladnička DEMO",
			category: 2,
			variants: [
				{ number: 31, name: "20 l" },
				{ number: 32, name: "35 l" },
			],
		},
	],
	categories: [
		{ number: 1, slug: "stresne-nosice", name: "Strešné nosiče" },
		{ number: 2, slug: "autochladnicky", name: "Autochladničky" },
	],
	users: [
		{ number: 1, email: "peter@example.test", firstName: "Peter", lastName: "Skúšobný" },
		{ number: 2, email: "eva@example.test", firstName: "Eva", lastName: "Ukážková" },
	],
	/** `customer` is the number of a user; without one it is an order of a guest. */
	orders: [
		{ number: 7201, email: "peter@example.test", customer: 1, lines: [{ number: 1, product: 1 }] },
		{
			number: 7202,
			email: "eva@example.test",
			customer: 2,
			lines: [
				{ number: 2, product: 2 },
				{ number: 3, product: 3, variant: 32 },
			],
		},
		{
			number: 7203,
			email: "host@example.test",
			lines: [
				{ number: 4, product: 1, quantity: 3 },
				{ number: 5, product: 3, variant: 31 },
			],
		},
	],
	/** Opened at /checkout?checkout=<Checkout:1 in base64>. */
	checkouts: [{ number: 1, email: null, address: null, metadata: {}, lines: [{ number: 91, product: 1 }] }],
};

const money = (amount) => ({ amount, currency: "EUR" });
const taxed = (amount) => ({
	gross: money(amount),
	net: money(amount / 1.23),
	tax: money(amount - amount / 1.23),
	currency: "EUR",
});
const connection = (nodes, { first, after, last, before } = {}) => {
	const until = before ? nodes.findIndex((node) => node.id === before) : nodes.length;
	const start = last
		? Math.max(0, until - last)
		: after
			? nodes.findIndex((node) => node.id === after) + 1
			: 0;
	const page = nodes.slice(start, last ? until : first ? start + first : undefined);
	return {
		edges: page.map((node) => ({ node, cursor: node.id })),
		totalCount: nodes.length,
		pageInfo: {
			hasNextPage: start + page.length < nodes.length,
			hasPreviousPage: start > 0,
			startCursor: page[0]?.id ?? null,
			endCursor: page.at(-1)?.id ?? null,
		},
	};
};

const channel = {
	__typename: "Channel",
	id: id("Channel", 1),
	slug: "sk-eur",
	name: "Slovensko",
	isActive: true,
	currencyCode: "EUR",
	defaultCountry: { code: "SK", country: "Slovakia" },
	countries: [{ code: "SK", country: "Slovakia" }],
	stockSettings: { allocationStrategy: "PRIORITIZE_HIGH_STOCK" },
};
const pairs = (values) => Object.entries(values).map(([key, value]) => ({ key, value }));
/** What the web writes with a completed checkout, for an order the test only describes. */
const proofOf = ({ invitation, email, channel = "sk-eur" }) =>
	JSON.stringify({
		version: 1,
		purpose: "review-invitation",
		completion: "01a2a39d-cf2b-453d-b416-d48d05fb7614",
		market: channel.slice(0, 2).toUpperCase(),
		state: "yes",
		recipient: `sha256:${createHash("sha256").update(email.replace(/\s+/g, "").toLowerCase()).digest("hex")}`,
		...invitation,
	});
const metafieldOf =
	(values) =>
	({ key }) =>
		values[key] ?? null;

const category = (number) => {
	const row = state.categories.find((each) => each.number === number);
	return (
		row && {
			__typename: "Category",
			id: id("Category", row.number),
			name: row.name,
			slug: row.slug,
			level: 0,
			metadata: [],
			metafield: () => null,
			ancestors: () => connection([]),
			children: () => connection([]),
			products: (args) =>
				connection(
					listed(args).filter((each) => each.category().id === id("Category", number)),
					args,
				),
		}
	);
};

function variant(row, { number, name }) {
	return {
		__typename: "ProductVariant",
		id: id("ProductVariant", number),
		name: name ?? row.name,
		sku: `DEMO-${number}`,
		quantityAvailable: 5,
		trackInventory: true,
		metafield: metafieldOf({ maky_composition: row.composition, cfm_availability_mode: "in_stock" }),
		metadata: [],
		media: [],
		attributes: () => [],
		pricing: { onSale: false, price: taxed(199), priceUndiscounted: taxed(199) },
		product: () => product(row),
	};
}

function product(row) {
	const variants = (row.variants ?? [{ number: row.number }]).map((each) => variant(row, each));
	return {
		__typename: "Product",
		id: id("Product", row.number),
		name: row.name,
		slug: row.slug,
		description,
		/** Saleor's own rating, which the shop must never show. */
		rating: row.rating ?? null,
		isAvailable: true,
		isAvailableForPurchase: !row.quote,
		created: "2026-01-01T00:00:00Z",
		updatedAt: "2026-01-01T00:00:00Z",
		metadata: [],
		metafield: () => null,
		media: [],
		attributes: [],
		collections: [],
		category: () => category(row.category),
		productType: { id: id("ProductType", 1), name: "Demo", slug: "demo" },
		variants,
		productVariants: (args) => connection(variants, args),
		defaultVariant: variants.length === 1 ? variants[0] : null,
		pricing: {
			onSale: false,
			priceRange: { start: taxed(199), stop: taxed(199) },
			priceRangeUndiscounted: { start: taxed(199), stop: taxed(199) },
		},
	};
}

/** What the CMS reads to work out a refund. Everything was paid once, by one payment. */
const sums = (row, lines) => {
	const goods =
		Math.round(lines.reduce((all, { totalPrice }) => all + totalPrice.gross.amount, 0) * 100) / 100;
	const total = Math.round((goods + 6) * 100) / 100;
	return {
		subtotal: taxed(goods),
		shippingPrice: taxed(6),
		total: taxed(total),
		totalCharged: money(row.paid === false ? 0 : total - (row.refunded ?? 0)),
		totalRefunded: money(row.refunded ?? 0),
		totalRefundPending: money(0),
		giftCards: [],
		payments: [{ capturedAmount: money(row.paid === false ? 0 : total) }],
		transactions: [],
	};
};

function order(row) {
	const user = state.users.find(({ number }) => number === row.customer);
	const lines = row.lines.map((line) => {
		const bought = state.products.find(({ number }) => number === line.product);
		const picked = pickedOf(bought, line);
		return {
			__typename: "OrderLine",
			id: id("OrderLine", line.number),
			productName: line.name ?? bought.name,
			translatedProductName: "",
			variantName: line.variantName ?? picked?.name ?? "",
			productSku: line.sku ?? null,
			productVariantId: line.variantId ?? null,
			translatedVariantName: "",
			quantity: line.quantity ?? 1,
			metadata: pairs({ ...(line.vehicle ? { maky_vehicle: line.vehicle } : {}), ...(line.metadata ?? {}) }),
			metafield: metafieldOf({ maky_vehicle: line.vehicle }),
			thumbnail: () => null,
			variant: bought && !line.deleted ? variant(bought, picked) : null,
			// What the order charged for the line (`gross`), which is not today's price of the variant.
			totalPrice: taxed(line.gross ?? 199),
			unitPrice: taxed((line.gross ?? 199) / (line.quantity ?? 1)),
			returned: line.returned,
			shipped: line.shipped !== false,
		};
	});
	const fulfilled = (status, some) => ({
		__typename: "Fulfillment",
		id: id("Fulfillment", `${row.number}-${status}`),
		status,
		created: row.created ?? "2026-11-28T10:00:00Z",
		trackingNumber: "",
		lines: some.map((line) => ({ id: line.id, quantity: line.quantity, orderLine: line })),
	});
	const shipped = lines.filter((line) => line.shipped && !line.returned);
	const returned = lines.filter((line) => line.returned);
	return {
		__typename: "Order",
		id: id("Order", row.number),
		number: String(row.number),
		created: row.created ?? "2026-11-28T10:00:00Z",
		status: row.status ?? "FULFILLED",
		statusDisplay: "Fulfilled",
		paymentStatus: row.paid === false ? "NOT_CHARGED" : "FULLY_CHARGED",
		isPaid: row.paid !== false,
		userEmail: row.email,
		user: user ? { id: id("User", user.number), email: user.email } : null,
		origin: row.replaces ? "REISSUE" : "CHECKOUT",
		original: row.replaces ? id("Order", row.replaces) : null,
		channel: { ...channel, slug: row.channel ?? "sk-eur" },
		metafield: metafieldOf({
			maky_review_invitation: row.invitation && JSON.stringify({ version: 1, ...row.invitation }),
			maky_review_invitation_proof: row.invitation && proofOf(row),
			...row.metadata,
		}),
		privateMetafield: metafieldOf({
			maky_delivery: row.delivery && JSON.stringify({ version: 1, lines: row.delivery }),
		}),
		lines,
		fulfillments: [
			...(shipped.length ? [fulfilled("FULFILLED", shipped)] : []),
			...(returned.length ? [fulfilled("RETURNED", returned)] : []),
		],
		...sums(row, lines),
		shippingAddress: null,
		billingAddress: null,
	};
}

/** What a line is about: its own variant, or the only one there is. */
const pickedOf = (bought, line) =>
	(bought?.variants ?? [{ number: bought?.number }]).find(
		({ number }) => !line.variant || number === line.variant,
	);
const checkoutRow = (wanted) => state.checkouts.find(({ number }) => id("Checkout", number) === wanted);

/** Two ways to have it brought: the same courier, paid before or, for 3 € more, at the door. */
const DELIVERIES = [
	{ id: id("ShippingMethod", 1), name: "Kuriér DEMO", price: money(6), metadata: [] },
	{
		id: id("ShippingMethod", 2),
		name: "Kuriér DEMO, dobierka",
		price: money(9),
		metadata: pairs({ maky_cod_for: id("ShippingMethod", 1) }),
	},
];

function checkout(row) {
	const delivery = DELIVERIES.find((each) => each.id === row.delivery);
	const sent = delivery?.price.amount ?? 6;
	return {
		__typename: "Checkout",
		id: id("Checkout", row.number),
		email: row.email,
		channel,
		languageCode: "SK_SK",
		isShippingRequired: true,
		metadata: () => pairs(row.metadata),
		metafield: ({ key }) => row.metadata[key] ?? null,
		shippingAddress: row.address,
		billingAddress: row.address,
		shippingMethods: DELIVERIES,
		...(delivery && { deliveryMethod: { __typename: "ShippingMethod", ...delivery } }),
		totalPrice: taxed(199 + sent),
		shippingPrice: taxed(sent),
		subtotalPrice: taxed(199),
		lines: row.lines.map((line) => {
			const bought = state.products.find(({ number }) => number === line.product);
			return {
				id: id("CheckoutLine", line.number),
				quantity: 1,
				metadata: [],
				totalPrice: taxed(199),
				unitPrice: taxed(199),
				undiscountedUnitPrice: money(199),
				undiscountedTotalPrice: money(199),
				variant: variant(bought, pickedOf(bought, line)),
			};
		}),
	};
}

/** Runs `change` on the checkout and answers like every checkout mutation. */
const changed = (wanted, change) => {
	const row = checkoutRow(wanted);
	if (!row) return { checkout: null, errors: [{ field: "id", message: "Not found", code: "NOT_FOUND" }] };
	change(row);
	return { checkout: checkout(row), errors: [] };
};

function place({ checkout: number, number: orderNumber, ...rest }) {
	const row = state.checkouts.find((each) => each.number === number);
	const choice = row.metadata.maky_review_invitation;
	const { version: _, ...invitation } = choice ? JSON.parse(choice) : {};
	state.orders.push({
		number: orderNumber,
		email: row.email,
		created: new Date().toISOString(),
		lines: row.lines,
		...(choice && { invitation }),
		...rest,
	});
	return state.orders.at(-1);
}

/** Not signed: the shop only reads the claims, and nothing outside this computer ever sees them. */
const token = (user, seconds) =>
	`${Buffer.from('{"alg":"none"}').toString("base64url")}.${Buffer.from(
		JSON.stringify({
			iss: API,
			exp: Math.floor(Date.now() / 1000) + seconds,
			user_id: id("User", user.number),
			email: user.email,
		}),
	).toString("base64url")}.demo`;

const userOf = (authorization) => {
	try {
		const claims = JSON.parse(Buffer.from((authorization ?? "").split(".")[1] ?? "", "base64url").toString());
		return claims.exp * 1000 > Date.now()
			? state.users.find(({ email }) => email === claims.email)
			: undefined;
	} catch {
		return undefined;
	}
};
const person = (row) => ({
	__typename: "User",
	id: id("User", row.number),
	email: row.email,
	firstName: row.firstName,
	lastName: row.lastName,
	isActive: true,
	isConfirmed: true,
	addresses: [],
	metadata: [],
});
/** Orders by their number and, as the withdrawal form asks for one, by their id. */
const numbered = (all, where) => {
	const rows = where?.ids ? all.filter(({ number }) => where.ids.includes(id("Order", number))) : all;
	const wanted = where?.number?.eq ?? where?.number?.oneOf ?? where?.number;
	return wanted === undefined || wanted === null
		? rows
		: rows.filter(({ number }) => [wanted].flat().map(String).includes(String(number)));
};
const newestFirst = (rows) => [...rows].sort((a, b) => b.number - a.number);
const listed = ({ where, filter } = {}) => {
	const ids = where?.ids ?? filter?.ids;
	return state.products.filter((row) => !ids || ids.includes(id("Product", row.number))).map(product);
};

const root = {
	shop: {
		name: "DEMO",
		domain: { host: "localhost", url: "http://localhost", sslEnabled: false },
		version: "3.23.31",
	},
	channels: () => [channel],
	channel: () => channel,
	product: ({ slug, id: wanted }) => {
		const row = state.products.find((each) => each.slug === slug || id("Product", each.number) === wanted);
		return row ? product(row) : null;
	},
	products: (args) => connection(listed(args), args),
	productVariant: ({ id: wanted }) =>
		state.products.flatMap((row) => product(row).variants).find((each) => each.id === wanted) ?? null,
	productVariants: (args) =>
		connection(
			state.products
				.flatMap((row) => product(row).variants)
				.filter((each) => !args.ids || args.ids.includes(each.id)),
			args,
		),
	category: ({ slug, id: wanted }) => {
		const row = state.categories.find((each) => each.slug === slug || id("Category", each.number) === wanted);
		return row ? category(row.number) : null;
	},
	categories: (args) =>
		connection(
			state.categories.map(({ number }) => category(number)),
			args,
		),
	collection: () => null,
	collections: () => connection([]),
	pages: () => connection([]),
	menu: () => null,
	attributes: () => connection([]),
	me: (_, { user }) =>
		user
			? {
					...person(user),
					orders: (args) =>
						connection(
							numbered(
								newestFirst(state.orders.filter(({ customer }) => customer === user.number)),
								args.where,
							).map(order),
							args,
						),
				}
			: null,
	order: ({ id: wanted }) => state.orders.map(order).find((each) => each.id === wanted) ?? null,
	orders: (args) =>
		connection(
			numbered(newestFirst(state.orders), args.where ?? { number: args.filter?.numbers }).map(order),
			args,
		),
	checkout: ({ id: wanted }) => {
		const row = checkoutRow(wanted);
		return row ? checkout(row) : null;
	},
	addressValidationRules: {
		countryCode: "SK",
		countryName: "SLOVAKIA",
		addressFormat: "%N%n%O%n%A%n%Z %C",
		addressLatinFormat: "%N%n%O%n%A%n%Z %C",
		allowedFields: ["name", "companyName", "streetAddress1", "streetAddress2", "postalCode", "city"],
		requiredFields: ["streetAddress1", "postalCode", "city"],
		upperFields: ["city"],
		countryAreaType: "province",
		postalCodeType: "postal",
		cityType: "city",
		postalCodeExamples: ["010 01"],
		countryAreaChoices: [],
	},
	checkoutCreate: () => {
		const row = {
			number: Math.max(0, ...state.checkouts.map(({ number }) => number)) + 1,
			email: null,
			address: null,
			metadata: {},
			lines: [],
		};
		state.checkouts.push(row);
		return { checkout: checkout(row), errors: [] };
	},
	checkoutLinesAdd: ({ id: wanted, lines }) =>
		changed(wanted, (row) => {
			for (const { variantId } of lines) {
				const of = (each) => product(each).variants.findIndex(({ id: every }) => every === variantId);
				const bought = state.products.find((each) => of(each) >= 0);
				row.lines.push({
					number: row.number * 100 + row.lines.length,
					product: bought.number,
					variant: bought.variants?.[of(bought)].number,
				});
			}
		}),
	checkoutEmailUpdate: ({ id: wanted, email }) => changed(wanted, (row) => (row.email = email)),
	checkoutShippingAddressUpdate: ({ id: wanted, shippingAddress }) =>
		changed(wanted, (row) => {
			const { country, ...address } = shippingAddress;
			row.address = { id: id("Address", 1), ...address, country: { code: country, country: "Slovakia" } };
		}),
	checkoutBillingAddressUpdate: ({ id: wanted }) => changed(wanted, () => {}),
	checkoutDeliveryMethodUpdate: ({ id: wanted, deliveryMethodId }) =>
		changed(wanted, (row) => (row.delivery = deliveryMethodId)),
	/** Only what is paid at the door can be ordered here. The order takes the metadata of both, as in Saleor. */
	checkoutComplete: ({ id: wanted, metadata = [] }) => {
		const row = checkoutRow(wanted);
		if (row?.delivery !== DELIVERIES[1].id)
			return { order: null, errors: [{ message: "Not paid", code: "CHECKOUT_NOT_FULLY_PAID" }] };
		state.checkouts.splice(state.checkouts.indexOf(row), 1);
		const placed = {
			number: Math.max(...state.orders.map(({ number }) => number)) + 1,
			email: row.email,
			created: new Date().toISOString(),
			status: "UNFULFILLED",
			lines: row.lines,
			metadata: { ...row.metadata, ...Object.fromEntries(metadata.map(({ key, value }) => [key, value])) },
		};
		state.orders.push(placed);
		return { order: order(placed), errors: [] };
	},
	updateMetadata: ({ id: wanted, input }) =>
		changed(wanted, ({ metadata }) => input.forEach(({ key, value }) => (metadata[key] = value))),
	deleteMetadata: ({ id: wanted, keys }) =>
		changed(wanted, ({ metadata }) => keys.forEach((key) => delete metadata[key])),
	tokenCreate: ({ email }) => {
		const user = state.users.find((each) => each.email === email);
		return user
			? {
					token: token(user, 3_600),
					refreshToken: token(user, 86_400),
					csrfToken: "demo",
					errors: [],
					user: person(user),
				}
			: {
					token: null,
					refreshToken: null,
					errors: [{ field: "email", message: "Unknown", code: "INVALID_CREDENTIALS" }],
				};
	},
	tokenRefresh: ({ refreshToken }) => {
		const user = userOf(refreshToken);
		return user
			? { token: token(user, 3_600), errors: [] }
			: { token: null, errors: [{ message: "Expired", code: "JWT_SIGNATURE_EXPIRED" }] };
	},
};

const EMPTY = { Int: 0, Float: 0, Boolean: false, DateTime: "2026-01-01T00:00:00Z", Date: "2026-01-01" };
function emptiest(type) {
	if (!isNonNullType(type)) return null;
	const inner = getNullableType(type);
	if (isListType(inner)) return [];
	const named = getNamedType(inner);
	if (isEnumType(named)) return named.getValues()[0].value;
	if (named.getFields) return {};
	return EMPTY[named.name] ?? "";
}

function fieldResolver(source, args, context, info) {
	const value = source?.[info.fieldName];
	const answer = typeof value === "function" ? value.call(source, args, context) : value;
	return answer === undefined ? emptiest(info.returnType) : answer;
}

const read = async (request) => {
	const chunks = [];
	for await (const chunk of request) chunks.push(chunk);
	return JSON.parse(Buffer.concat(chunks).toString() || "null");
};

/**
 * What the shop was asked since the last GET /calls, per operation, and how it has to behave until the next
 * POST /calls: {delay: 150} answers that late, {fail: {operation, at}} refuses one call of an operation.
 */
let calls = {};
let behaviour = {};
async function counted(body, user) {
	const name = body.operationName ?? /\b(?:query|mutation)\s+(\w+)/.exec(body.query)?.[1] ?? "unnamed";
	const seen = (calls[name] ??= { count: 0, running: 0, atOnce: 0, bytes: 0 });
	const turn = ++seen.count;
	seen.atOnce = Math.max(seen.atOnce, ++seen.running);
	if (behaviour.delay) await new Promise((resolve) => setTimeout(resolve, behaviour.delay));
	const { fail } = behaviour;
	const result =
		fail?.operation === name && fail.at === turn
			? { errors: [{ message: "The sandbox told the shop to fail." }] }
			: await answer(body, user);
	seen.bytes += Buffer.byteLength(JSON.stringify(result));
	seen.running -= 1;
	return result;
}

async function answer({ query, variables, operationName }, user) {
	const document = parse(query);
	const errors = validateLikeSaleor(schema, document);
	if (errors.length) {
		console.error("[saleor] refused", operationName ?? "", errors[0].message);
		return { errors };
	}
	return execute({
		schema,
		document,
		rootValue: root,
		variableValues: variables,
		operationName,
		contextValue: { user },
		fieldResolver,
	});
}

createServer(async (request, response) => {
	const json = (body) => {
		response.setHeader("content-type", "application/json");
		response.end(JSON.stringify(body));
	};
	// The sign-in form of the shop asks Saleor from the browser.
	response.setHeader("access-control-allow-origin", request.headers.origin ?? "*");
	response.setHeader("access-control-allow-headers", "authorization, authorization-bearer, content-type");
	response.setHeader("access-control-allow-credentials", "true");
	if (request.method === "OPTIONS") return response.end();
	try {
		if (request.url === "/state") {
			if (request.method === "POST") Object.assign(state, await read(request));
			return json(state);
		}
		if (request.url === "/calls") {
			if (request.method === "POST") behaviour = (await read(request)) ?? {};
			const seen = calls;
			calls = {};
			return json(seen);
		}
		if (request.url === "/place" && request.method === "POST") return json(place(await read(request)));
		const body = await read(request);
		const user = userOf(request.headers.authorization ?? request.headers["authorization-bearer"]);
		json(
			Array.isArray(body)
				? await Promise.all(body.map((each) => counted(each, user)))
				: await counted(body, user),
		);
	} catch (error) {
		response.statusCode = 400;
		json({ errors: [{ message: String(error) }] });
	}
}).listen(PORT, "127.0.0.1", () => console.log(`[saleor] ready on ${API}`));
