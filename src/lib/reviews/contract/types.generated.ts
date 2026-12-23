// Generated from reviews-v1/{schema,operations}.json by scripts/generate-reviews-types.mjs. Do not edit.

export type Uuid = string;

/** The secret of a link or of a session. Never in a URL query, a log or analytics. */
export type Secret = string;

export type Market = "SK" | "CZ" | "PL" | "HU" | "RO" | "AT" | "DE" | "IT" | "FR" | "ES" | "US" | "CA";

export type Language = "sk" | "cs" | "pl" | "hu" | "ro" | "de" | "it" | "fr" | "es" | "en";

export type Instant = string;

export type SaleorId = string;

export type Email = string;

/** What a rating belongs to. The three kinds never add up. */
export type Subject = string;

/** What `eligibility` issued for one target. Bound to one person, valid for two hours. */
export type Choice = string;

/** A random id of one browser. The CMS keeps only its keyed digest. */
export type Visitor = string;

export type Stars = number;

/** Votes for 1, 2, 3, 4 and 5 stars. Every other number comes from it. */
export type Stars1to5 = ReadonlyArray<number>;

export type PartState = "none" | "waiting" | "approved" | "returned" | "rejected";

export type RatingState = "counted" | "held" | "withdrawn";

export type ReviewKind = "product" | "part" | "shop";

export type QuestionState = "waiting" | "asked-back" | "answered" | "published" | "closed" | "withdrawn";

export type DecisionReason =
	| "personal-data"
	| "photo-rights"
	| "advertising"
	| "abuse"
	| "dangerous-advice"
	| "fraud"
	| "duplicate"
	| "off-topic";

/** What is on in one market. Taking back, unsubscribing and the author's own list are never switched off. */
export type Capabilities = {
	readonly reading: boolean;
	readonly cards: boolean;
	readonly submissions: boolean;
	readonly guests: boolean;
	readonly editing: boolean;
	readonly shop: boolean;
	readonly questions: boolean;
	readonly fit: boolean;
	readonly parts: boolean;
	readonly photos: boolean;
	readonly invitations: boolean;
	readonly reminder: boolean;
	readonly sorting: boolean;
	readonly seo: boolean;
	readonly export: boolean;
	readonly translations: boolean;
	readonly community: boolean;
};

/** Shop only. Never part of the shop stars. */
export type Aspects = {
	readonly selection?: null | Stars;
	readonly delivery?: null | Stars;
	readonly packaging?: null | Stars;
	readonly communication?: null | Stars;
};

/** Question id → option id of the dictionary. At most three; an unknown pair is refused. */
export type Answers = Readonly<Record<string, string>>;

/** The exact mean, or null without a vote. The web rounds for display only. */
export type Summary = {
	readonly mean: null | number;
	readonly ratingCount: number;
	readonly stars1to5: Stars1to5;
	readonly textReviewCount: number;
};

export type Dictionary = {
	readonly id: string;
	readonly questions: ReadonlyArray<{
		readonly id: string;
		readonly label: string;
		readonly options: ReadonlyArray<{ readonly id: string; readonly label: string }>;
	}>;
};

export type OrderLine = {
	readonly category: null | string;
	readonly composition: null | string;
	readonly id: string;
	readonly imageUrl: null | string;
	readonly name: string;
	readonly productId: null | string;
	readonly quantity: number;
	readonly variantId: null | string;
	readonly variantName: null | string;
	readonly vehicle: null | string;
};

/** The little of an order a rating needs. No address, price or payment. */
export type OrderFacts = {
	readonly channel: string;
	readonly customerId: null | string;
	readonly deliveries: ReadonlyArray<{
		readonly at: Instant;
		readonly lineId: string;
		readonly source: string;
		readonly parcel?: null | string;
		readonly quantity?: number;
	}>;
	readonly email: Email;
	readonly fulfillments: ReadonlyArray<{
		readonly lines: ReadonlyArray<{ readonly lineId: string; readonly quantity: number }>;
		readonly status: string;
	}>;
	readonly id: string;
	readonly instance: string;
	readonly invitation: null | { readonly at: Instant; readonly notice: string };
	readonly lines: ReadonlyArray<OrderLine>;
	readonly number: string;
	readonly placedAt: Instant;
	readonly replaces: null | string;
	readonly status: string;
};

/** Saleor variant metafield `maky_composition`, written by CFM. The intervals must not overlap. */
export type Composition = {
	readonly version: 1;
	readonly versions: ReadonlyArray<{
		readonly barsPerSet?: null | number;
		readonly components: ReadonlyArray<{
			readonly id: string;
			readonly label?: string;
			readonly lengthMm?: null | number;
			readonly maker: string;
			readonly quantity: number;
			readonly revision: number | string;
			readonly role: string;
		}>;
		readonly source: string;
		readonly validFrom: Instant;
		readonly validTo: null | Instant;
	}>;
};

/** Saleor order private metafield `maky_delivery`, written by the carrier integration. Version 1 proves one piece of a line, version 2 any number. */
export type Delivery =
	| {
			readonly version: 1;
			readonly lines: ReadonlyArray<{
				readonly at: Instant;
				readonly lineId: string;
				readonly source: string;
			}>;
	  }
	| {
			readonly version: 2;
			readonly events: ReadonlyArray<{
				readonly event: string;
				readonly parcel: string;
				readonly lineId: string;
				readonly quantity: number;
				readonly state: "delivered" | "corrected" | "cancelled";
				readonly at: Instant;
				readonly recordedAt: Instant;
				readonly source: string;
			}>;
	  };

/** Saleor order metafield `maky_review_invitation`: written for a ticked box, otherwise an empty text. It counts only together with `invitationProof`. */
export type InvitationChoice = { readonly version: 1; readonly at: Instant; readonly notice: string };

/** Saleor order metafield `maky_review_invitation_proof`, written only in `checkoutComplete(metadata:)`, for every choice. */
export type InvitationProof = {
	readonly version: 1;
	readonly purpose: "review-invitation";
	readonly state: "yes" | "no" | "unknown";
	readonly at: Instant;
	readonly completion: Uuid;
	readonly notice: null | string;
	readonly market: Market;
	readonly recipient: null | string;
};

export type Actor =
	| { readonly type: "session"; readonly session: Secret }
	| {
			readonly type: "account";
			readonly customerId: SaleorId;
			readonly email: Email;
			readonly instance: string;
			readonly orders: ReadonlyArray<OrderFacts>;
	  };

export type Content = {
	readonly stars: Stars;
	readonly text?: null | string;
	readonly signature?: null | string;
	readonly vehicle?: null | string;
	readonly answers?: null | Answers;
	readonly aspects?: null | Aspects;
	readonly photos?: null | ReadonlyArray<Uuid>;
};

export type Entry = {
	readonly choice: Choice;
	readonly stars: Stars;
	readonly text?: null | string;
	readonly signature?: null | string;
	readonly vehicle?: null | string;
	readonly answers?: null | Answers;
	readonly aspects?: null | Aspects;
	readonly photos?: null | ReadonlyArray<Uuid>;
};

export type PartResult = {
	readonly id: Uuid;
	readonly kind: ReviewKind;
	readonly photos: number;
	readonly rating: RatingState;
	readonly signature: PartState;
	readonly text: PartState;
	readonly vehicle: PartState;
	readonly version: number;
};

/** For the author only. */
export type OwnReview = {
	readonly answers: Answers;
	readonly aspects: Aspects;
	readonly decisions: Readonly<
		Record<string, { readonly at: Instant; readonly note: null | string; readonly reason: DecisionReason }>
	>;
	readonly editedAt: null | Instant;
	readonly id: Uuid;
	readonly kind: ReviewKind;
	readonly partLabel: null | string;
	readonly photos: ReadonlyArray<{
		readonly id: Uuid;
		readonly preview: string;
		readonly state: "draft" | "waiting" | "approved" | "rejected" | "returned";
	}>;
	readonly product: null | {
		readonly id: string;
		readonly imageUrl: null | string;
		readonly name: string;
		readonly variantId: null | string;
		readonly variantName: null | string;
	};
	readonly proposal: null | string;
	readonly publicText: null | string;
	readonly rating: RatingState;
	readonly reply: null | { readonly at: Instant; readonly text: string };
	readonly signature: null | string;
	readonly stars: Stars;
	readonly states: { readonly signature: PartState; readonly text: PartState; readonly vehicle: PartState };
	readonly submittedAt: Instant;
	readonly text: null | string;
	readonly vehicle: null | string;
	readonly version: number;
};

export type Option = {
	readonly choice: null | Choice;
	readonly existing: null | OwnReview;
	readonly reason: OptionReason;
};

export type OptionReason =
	| "ok"
	| "cancelled"
	| "not-received"
	| "no-variant"
	| "no-composition"
	| "same-as-product"
	| "replacement"
	| "replacement-differs"
	| "other-access"
	| "capability-off";

export type Purchase = {
	readonly lines: ReadonlyArray<{
		readonly deliveredAt: null | Instant;
		readonly dictionary: null | Dictionary;
		readonly id: string;
		readonly imageUrl: null | string;
		readonly name: string;
		readonly part: {
			readonly label: null | string;
			readonly choice: null | Choice;
			readonly existing: null | OwnReview;
			readonly reason: OptionReason;
		};
		readonly product: Option;
		readonly productId: null | string;
		readonly quantity: number;
		readonly returned: boolean;
		readonly variantId: null | string;
		readonly variantName: null | string;
		readonly vehicle: null | string;
	}>;
	readonly market: Market;
	readonly order: { readonly id: string; readonly number: string; readonly placedAt: Instant };
	readonly photos: boolean;
	readonly shop: Option;
};

/** For the author only. */
export type OwnQuestion = {
	readonly askedAt: Instant;
	readonly emailConfirmed: boolean;
	readonly id: Uuid;
	readonly mayPublish: boolean;
	readonly messages: ReadonlyArray<{
		readonly at: Instant;
		readonly from: "customer" | "team";
		readonly text: string;
	}>;
	readonly product: {
		readonly id: string;
		readonly name: string;
		readonly slug: null | string;
		readonly variantId: string;
		readonly variantName: null | string;
	};
	readonly proposal: null | string;
	readonly proposalRevision: null | number;
	readonly publicAnswer: null | string;
	readonly publicQuestion: null | string;
	readonly question: string;
	readonly state: QuestionState;
	readonly vehicle: null | string;
	readonly version: number;
};

/** The verdict of CFM an answer about fit stands on. The web hides the answer when the version it serves differs. */
export type Basis = {
	readonly checkedAt: Instant;
	readonly result: "fits" | "does-not-fit";
	readonly source: string;
	readonly variantId: string;
	readonly vehicle: null | string;
	readonly version: string;
};

/** `translation` is `text` by a machine in the language of the market, or null. It never stands without the original. */
export type PublicReview = {
	readonly answers: ReadonlyArray<{
		readonly dictionary: string;
		readonly option: string;
		readonly question: string;
	}>;
	readonly aspects: Aspects;
	readonly author: null | string;
	readonly editedAt: null | Instant;
	readonly helpful: number;
	readonly id: Uuid;
	readonly kind: ReviewKind;
	readonly language: Language;
	readonly photos: ReadonlyArray<{
		readonly alt: null | string;
		readonly height: number;
		readonly id: Uuid;
		readonly width: number;
	}>;
	readonly product: null | {
		readonly id: null | string;
		readonly name: string;
		readonly variantId: null | string;
		readonly variantName: null | string;
	};
	readonly publishedAt: Instant;
	readonly reply: null | { readonly at: Instant; readonly text: string };
	readonly stars: Stars;
	readonly text: null | string;
	readonly translation: null | string;
	readonly vehicle: null | string;
	readonly verifiedPurchase: true;
};

/** One checked pair. The first answer is always ours. */
export type PublicQuestion = {
	readonly answeredAt: Instant;
	readonly answers: ReadonlyArray<{
		readonly basis: null | Basis;
		readonly by: "maky" | "buyer";
		readonly class: "general" | "fit" | "experience";
		readonly helpful: number;
		readonly id: Uuid;
		readonly text: string;
	}>;
	readonly id: Uuid;
	readonly language: Language;
	readonly question: string;
};

export type RequestAccessRequest = {
	readonly version: 1;
	readonly email: Email;
	readonly market: Market;
	readonly orderNumber: string;
	readonly visitor?: null | Visitor;
};

export type ResponseAccessRequest = { readonly version: 1; readonly ok: true; readonly state: "accepted" };

export type RequestAccessExchange = {
	readonly version: 1;
	readonly expects: "review" | "question";
	readonly token: Secret;
};

export type ResponseAccessExchange = {
	readonly version: 1;
	readonly ok: true;
	readonly expiresAt: Instant;
	readonly session: Secret;
};

export type RequestAccessRevoke = { readonly version: 1; readonly session: Secret };

export type ResponseAccessRevoke = { readonly version: 1; readonly ok: true };

export type RequestUnsubscribe = { readonly version: 1; readonly token: string };

export type ResponseUnsubscribe = { readonly version: 1; readonly ok: true };

export type RequestEligibility = { readonly version: 1; readonly actor: Actor };

export type ResponseEligibility = {
	readonly version: 1;
	readonly ok: true;
	readonly purchases: ReadonlyArray<Purchase>;
};

export type RequestSubmissions = {
	readonly version: 1;
	readonly actor: Actor;
	readonly entries: ReadonlyArray<Entry>;
	readonly language: Language;
	readonly privateHelp?: null | { readonly requested: boolean; readonly message?: null | string };
	readonly received?: null | boolean;
};

export type ResponseSubmissions = {
	readonly version: 1;
	readonly ok: true;
	readonly help: null | { readonly state: "accepted" };
	readonly replayed: boolean;
	readonly results: ReadonlyArray<PartResult>;
	readonly submission: Uuid;
};

export type RequestSubmissionsStatus = {
	readonly version: 1;
	readonly actor: Actor;
	readonly submission: Uuid;
};

export type ResponseSubmissionsStatus = ResponseSubmissions;

export type RequestMine = {
	readonly version: 1;
	readonly actor: Actor;
	readonly cursor?: null | string;
	readonly limit?: null | number;
};

export type ResponseMine = {
	readonly version: 1;
	readonly ok: true;
	readonly reviews: ReadonlyArray<OwnReview>;
	readonly next: null | string;
};

export type RequestMineUpdate = {
	readonly version: 1;
	readonly actor: Actor;
	readonly id: Uuid;
	readonly expectedVersion: number;
	readonly content: Content;
};

export type ResponseMineUpdate = {
	readonly version: 1;
	readonly ok: true;
	readonly replayed: boolean;
	readonly result: PartResult;
};

export type RequestMineWithdraw = { readonly version: 1; readonly actor: Actor; readonly id: Uuid };

export type ResponseMineWithdraw = { readonly version: 1; readonly ok: true; readonly result: PartResult };

export type RequestMineAcceptProposal = {
	readonly version: 1;
	readonly actor: Actor;
	readonly id: Uuid;
	readonly expectedVersion: number;
};

export type ResponseMineAcceptProposal = {
	readonly version: 1;
	readonly ok: true;
	readonly result: PartResult;
};

/** Exactly one of `choice` (new rating) and `id` (own rating). */
export type RequestMedia = {
	readonly version: 1;
	readonly actor: Actor;
	readonly choice?: null | Choice;
	readonly id?: null | Uuid;
	readonly data: string;
	readonly rights: true;
};

export type ResponseMedia = {
	readonly version: 1;
	readonly ok: true;
	readonly photo: { readonly id: Uuid; readonly preview: string };
};

export type RequestMediaRemove = { readonly version: 1; readonly actor: Actor; readonly id: Uuid };

export type ResponseMediaRemove = { readonly version: 1; readonly ok: true };

export type RequestQuestions = {
	readonly version: 1;
	readonly actor?: null | Actor;
	readonly email: Email;
	readonly fitVersion?: null | string;
	readonly language: Language;
	readonly market: Market;
	readonly mayPublish?: null | boolean;
	readonly product: {
		readonly name: string;
		readonly productId: SaleorId;
		readonly slug?: null | string;
		readonly variantId: SaleorId;
		readonly variantName?: null | string;
	};
	readonly question: string;
	readonly vehicle?: null | string;
	readonly visitor?: null | Visitor;
};

export type ResponseQuestions = {
	readonly version: 1;
	readonly ok: true;
	readonly emailConfirmed: boolean;
	readonly question: { readonly id: Uuid; readonly state: QuestionState };
	readonly replayed: boolean;
};

export type RequestQuestionsMine = {
	readonly version: 1;
	readonly actor: Actor;
	readonly cursor?: null | string;
	readonly limit?: null | number;
};

export type ResponseQuestionsMine = {
	readonly version: 1;
	readonly ok: true;
	readonly questions: ReadonlyArray<OwnQuestion>;
	readonly next: null | string;
};

/** At least one of `text` and `mayPublish`. */
export type RequestQuestionsFollowUp = {
	readonly version: 1;
	readonly actor: Actor;
	readonly id: Uuid;
	readonly text?: null | string;
	readonly mayPublish?: null | boolean;
};

export type ResponseQuestionsFollowUp = {
	readonly version: 1;
	readonly ok: true;
	readonly questions: ReadonlyArray<OwnQuestion>;
};

export type RequestQuestionsAcceptProposal = {
	readonly version: 1;
	readonly actor: Actor;
	readonly id: Uuid;
	readonly proposalRevision: number;
	readonly mayPublish?: null | true;
};

export type ResponseQuestionsAcceptProposal = {
	readonly version: 1;
	readonly ok: true;
	readonly questions: ReadonlyArray<OwnQuestion>;
};

export type RequestQuestionsWithdraw = { readonly version: 1; readonly actor: Actor; readonly id: Uuid };

export type ResponseQuestionsWithdraw = {
	readonly version: 1;
	readonly ok: true;
	readonly questions: ReadonlyArray<OwnQuestion>;
};

export type RequestQuestionsBuyerAnswer = {
	readonly version: 1;
	readonly actor: Actor;
	readonly id: Uuid;
	readonly text: string;
};

export type ResponseQuestionsBuyerAnswer = {
	readonly version: 1;
	readonly ok: true;
	readonly state: "waiting";
};

export type RequestQuestionsBases = {
	readonly version: 1;
	readonly cursor?: null | string;
	readonly limit?: null | number;
};

/** What the answers about fit that are on the web now stand on, one entry per variant and version. */
export type ResponseQuestionsBases = {
	readonly version: 1;
	readonly ok: true;
	readonly items: ReadonlyArray<{
		readonly basisVersion: string;
		readonly productId: SaleorId;
		readonly variantId: SaleorId;
	}>;
	readonly next: null | string;
};

/** null: nothing is documented about the variant any more. */
export type RequestQuestionsBasisChanged = {
	readonly version: 1;
	readonly basisVersion: null | string;
	readonly variantId: SaleorId;
};

export type ResponseQuestionsBasisChanged = {
	readonly version: 1;
	readonly ok: true;
	readonly hidden: number;
};

export type RequestSignalsHelpful = {
	readonly version: 1;
	readonly actor?: null | Actor;
	readonly type: "review" | "answer";
	readonly id: Uuid;
	readonly active: boolean;
	readonly visitor: Visitor;
};

export type ResponseSignalsHelpful = { readonly version: 1; readonly ok: true; readonly helpful: number };

export type RequestReports = {
	readonly version: 1;
	readonly type: "review" | "answer";
	readonly id: Uuid;
	readonly note?: null | string;
	readonly reason: "personal-data" | "untrue" | "abuse" | "dangerous" | "other";
	readonly visitor: Visitor;
};

export type ResponseReports = { readonly version: 1; readonly ok: true; readonly state: "accepted" };

export type PublicSummariesRequest = {
	readonly version: 1;
	readonly market: Market;
	readonly items: ReadonlyArray<{ readonly subject: Subject; readonly component?: null | Subject }>;
	readonly surface?: null | "card" | "detail";
};

/** In the order asked for. An unrated subject has zeros and a null mean. `enabled` is about ratings; `questionCount` follows the questions switch. */
export type PublicSummaries = {
	readonly version: 1;
	readonly ok: true;
	readonly enabled: boolean;
	readonly market: Market;
	readonly items: ReadonlyArray<{
		readonly component: null | {
			readonly subject: Subject;
			readonly mean: null | number;
			readonly ratingCount: number;
			readonly stars1to5: Stars1to5;
			readonly textReviewCount: number;
		};
		readonly own: Summary;
		readonly questionCount: number;
		readonly revision: number;
		readonly subject: Subject;
	}>;
};

/** `summary` never changes with a filter; `total` does. */
export type PublicReviews = {
	readonly version: 1;
	readonly ok: true;
	readonly answers: ReadonlyArray<{
		readonly dictionary: string;
		readonly options: ReadonlyArray<{ readonly option: string; readonly votes: number }>;
		readonly question: string;
		readonly total: number;
	}>;
	readonly enabled: boolean;
	readonly market: Market;
	readonly next: null | string;
	readonly reviews: ReadonlyArray<PublicReview>;
	readonly subject: Subject;
	readonly summary: null | Summary;
	readonly total: number;
	readonly vehicles: ReadonlyArray<{ readonly name: string; readonly votes: number }>;
};

/** One page of every rated product of the market, the best rated first, by vectors/rating-maths.json. Pages belong together only with the same `revision`. Only `state: complete` and all its pages may order or filter a listing. */
export type PublicRated = {
	readonly version: 1;
	readonly ok: true;
	readonly enabled: boolean;
	readonly market: Market;
	readonly items: ReadonlyArray<{
		readonly product: SaleorId;
		readonly stars1to5: Stars1to5;
		readonly variant: SaleorId;
	}>;
	readonly next: null | string;
	readonly revision: null | string;
	readonly state: "complete" | "off" | "too-many";
	readonly total: number;
};

export type PublicShop =
	| { readonly version: 1; readonly ok: true; readonly enabled: false; readonly market: Market }
	| {
			readonly version: 1;
			readonly ok: true;
			readonly enabled: true;
			readonly market: Market;
			readonly aspects: ReadonlyArray<{
				readonly aspect: "selection" | "delivery" | "packaging" | "communication";
				readonly mean: number;
				readonly ratingCount: number;
			}>;
			readonly expiresAt: null | Instant;
			readonly from: Instant;
			readonly summary: Summary;
			readonly to: Instant;
	  };

export type PublicQuestions = {
	readonly version: 1;
	readonly ok: true;
	readonly enabled: boolean;
	readonly market: Market;
	readonly questions: ReadonlyArray<PublicQuestion>;
	readonly subject: Subject;
	readonly total: number;
};

export type PublicSettings = {
	readonly version: 1;
	readonly ok: true;
	readonly capabilities: Capabilities;
	readonly market: Market;
};

/** What has changed since `after`. `reset`: the changes do not follow, everything kept so far has to be read again. */
export type PublicChanges = {
	readonly version: 1;
	readonly ok: true;
	readonly cursor: null | string;
	readonly market: Market;
	readonly more: boolean;
	readonly questions: ReadonlyArray<Subject>;
	readonly state: "ok" | "reset";
	readonly subjects: ReadonlyArray<Subject>;
};

export type Error = {
	readonly version: 1;
	readonly ok: false;
	readonly error: { readonly code: string; readonly field?: string; readonly reference: string };
};

/** The `reviews` part of the web event (storefront-cms-v3, `entitySlug: "reviews"`). */
export type EventScope = {
	readonly market: Market;
	readonly questions: ReadonlyArray<Subject>;
	readonly subjects: ReadonlyArray<Subject>;
	readonly urgent: boolean;
};

/** The exact car. A person at the desk names it, nobody chooses the verdict. */
export type FitVehicle = {
	readonly body: string;
	readonly generation: string;
	readonly make: string;
	readonly model: string;
	readonly other: null | string;
	readonly roof: string;
	readonly year: number;
};

/** Payload asks CFM (`CFM_FIT_URL`) before an answer about fit goes on the web, and every hour after that. */
export type FitCheckRequest = {
	readonly version: 1;
	readonly variantId: SaleorId;
	readonly vehicle: FitVehicle;
};

/** It repeats the question. A verdict older than 48 hours, or about anything else than asked, is refused. */
export type FitCheckResponse = {
	readonly version: 1;
	readonly variantId: SaleorId;
	readonly vehicle: FitVehicle;
	readonly result: "fits" | "does-not-fit" | "unknown";
	readonly basisVersion: string;
	readonly evidence: number;
	readonly source: string;
	readonly checkedAt: Instant;
};

/** The signed operations. The key is the path after `/api/reviews/v1/`. */
export type ReviewsOperations = {
	readonly "access/request": {
		readonly request: RequestAccessRequest;
		readonly response: ResponseAccessRequest;
	};
	readonly "access/exchange": {
		readonly request: RequestAccessExchange;
		readonly response: ResponseAccessExchange;
	};
	readonly "access/revoke": {
		readonly request: RequestAccessRevoke;
		readonly response: ResponseAccessRevoke;
	};
	readonly unsubscribe: { readonly request: RequestUnsubscribe; readonly response: ResponseUnsubscribe };
	readonly eligibility: { readonly request: RequestEligibility; readonly response: ResponseEligibility };
	readonly submissions: { readonly request: RequestSubmissions; readonly response: ResponseSubmissions };
	readonly "submissions/status": {
		readonly request: RequestSubmissionsStatus;
		readonly response: ResponseSubmissionsStatus;
	};
	readonly mine: { readonly request: RequestMine; readonly response: ResponseMine };
	readonly "mine/update": { readonly request: RequestMineUpdate; readonly response: ResponseMineUpdate };
	readonly "mine/withdraw": {
		readonly request: RequestMineWithdraw;
		readonly response: ResponseMineWithdraw;
	};
	readonly "mine/accept-proposal": {
		readonly request: RequestMineAcceptProposal;
		readonly response: ResponseMineAcceptProposal;
	};
	readonly media: { readonly request: RequestMedia; readonly response: ResponseMedia };
	readonly "media/remove": { readonly request: RequestMediaRemove; readonly response: ResponseMediaRemove };
	readonly questions: { readonly request: RequestQuestions; readonly response: ResponseQuestions };
	readonly "questions/mine": {
		readonly request: RequestQuestionsMine;
		readonly response: ResponseQuestionsMine;
	};
	readonly "questions/follow-up": {
		readonly request: RequestQuestionsFollowUp;
		readonly response: ResponseQuestionsFollowUp;
	};
	readonly "questions/accept-proposal": {
		readonly request: RequestQuestionsAcceptProposal;
		readonly response: ResponseQuestionsAcceptProposal;
	};
	readonly "questions/withdraw": {
		readonly request: RequestQuestionsWithdraw;
		readonly response: ResponseQuestionsWithdraw;
	};
	readonly "questions/buyer-answer": {
		readonly request: RequestQuestionsBuyerAnswer;
		readonly response: ResponseQuestionsBuyerAnswer;
	};
	readonly "questions/bases": {
		readonly request: RequestQuestionsBases;
		readonly response: ResponseQuestionsBases;
	};
	readonly "questions/basis-changed": {
		readonly request: RequestQuestionsBasisChanged;
		readonly response: ResponseQuestionsBasisChanged;
	};
	readonly "signals/helpful": {
		readonly request: RequestSignalsHelpful;
		readonly response: ResponseSignalsHelpful;
	};
	readonly reports: { readonly request: RequestReports; readonly response: ResponseReports };
};

export type ReviewsErrorCode =
	| "ALREADY_REVIEWED"
	| "AUTH_UNAVAILABLE"
	| "BODY_TOO_LARGE"
	| "CAPABILITY_OFF"
	| "CHOICE_NOT_ALLOWED"
	| "IDEMPOTENCY_CONFLICT"
	| "INTERNAL_ERROR"
	| "INVALID_IDEMPOTENCY_KEY"
	| "INVALID_JSON"
	| "INVALID_REQUEST"
	| "INVALID_SIGNATURE"
	| "INVALID_TIMESTAMP"
	| "LINK_NOT_VALID"
	| "NOT_FOUND"
	| "ORDERS_UNAVAILABLE"
	| "PHOTO_REFUSED"
	| "RECEIPT_NOT_CONFIRMED"
	| "SESSION_ENDED"
	| "STALE_TIMESTAMP"
	| "TOO_LARGE"
	| "TOO_MANY_PHOTOS"
	| "TOO_MANY_REQUESTS"
	| "UNSUPPORTED_MEDIA_TYPE"
	| "VERSION_CONFLICT";
