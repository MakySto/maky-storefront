import { filled, type ReviewsCopy } from "./copy";
import { type Failure } from "./result";

/** What a customer reads when a command did not go through. Always says what to do next. */
export function failureText({ code, minutes }: Failure, errors: ReviewsCopy["errors"]): string {
	switch (code) {
		case "SIGNED_OUT":
			return errors.signIn;
		case "SESSION_ENDED":
		case "LINK_NOT_VALID":
			return errors.sessionEnded;
		case "TOO_MANY_REQUESTS":
			return filled(errors.tooMany, { minutes: minutes ?? 15 });
		case "CAPABILITY_OFF":
			return errors.off;
		case "ALREADY_REVIEWED":
			return errors.already;
		case "VERSION_CONFLICT":
		case "IDEMPOTENCY_CONFLICT":
			return errors.conflict;
		case "CHOICE_NOT_ALLOWED":
		case "NOT_FOUND":
			return errors.choice;
		case "ORDERS_UNAVAILABLE":
			return errors.orders;
		case "PHOTO_REFUSED":
			return errors.photo;
		case "TOO_LARGE":
			return errors.photoSize;
		case "TOO_MANY_PHOTOS":
			return errors.photoCount;
		case "INVALID_REQUEST":
			return errors.field;
		default:
			return errors.again;
	}
}
