import "server-only";
import { type ComponentProps } from "react";
import { RefreshStorefrontSessionDocument } from "@/gql/graphql";
import { SessionRenewalClient } from "./session-renewal-client";

// Keep the generated catalogue of operations out of the header's browser bundle.
// Send just the static mutation text when renewal is necessary. Its variables stay in the browser.
export function SessionRenewal(props: Omit<ComponentProps<typeof SessionRenewalClient>, "query">) {
	return <SessionRenewalClient {...props} query={RefreshStorefrontSessionDocument.toString()} />;
}
