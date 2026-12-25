# Contact support v1

The CMS owns this additive extension to `forms-backend-v1` revision 1.3.0.
The storefront consumes a copy under the same relative path. The original
manifest, fixtures, and signatures stay unchanged.

## Submission

`POST /api/forms/contact` retains its existing signed headers, response,
and duplicate rules. To validate the extended body, remove only the optional
`product` property, validate the rest against the CMS `contact.schema.json`
and check the property, if present, with `product.schema.json`. This projection
is for validation only. The signature covers the complete wire bytes.
A non-null product requires `topic` set to `productAdvice`. The normalized
slug and public variant code participate in duplicate detection. They are
customer input and confer no access rights.

A storefront example follows. The code identifies the chosen variant to
the reader. Internal SKUs and query strings stay out of the submission.

```json
{
	"submissionId": "70aac65e-5724-4a2d-b1ef-c88260b4c008",
	"source": "guest",
	"market": "SK",
	"locale": "sk",
	"customer": { "name": "Test", "email": "shopper@example.com" },
	"topic": "productAdvice",
	"product": { "slug": "stresny-box-123", "variant": "ABC-123" },
	"order": null,
	"message": "Bude box pasovať na moje auto?",
	"privacyNoticeVersion": "privacy-sk-v1"
}
```

For order enquiries send `order` as an object, e.g. `{"orderNumber":"ORD-23"}`.
Only the server may add `saleorOrderId` and `saleorCustomerId` after confirming
the e-mail address and ownership via the authenticated user's orders. The
storefront checks the first 100 and keeps the reference alone for manual
review when a match cannot be established.

## Customer reply

`POST /api/contact-requests/follow-up` uses the storefront's existing signed
JSON transport. Use a fresh submission UUID for each new message and keep
it on retries. The raw body, including token, is limited to 65,536 bytes.
Use the same `X-Maky-Forms-Submission-Id` as in the body and send the usual
timestamp and signature. See `follow-up.schema.json` for a synthetic request.

A staff reply includes a single-use link valid for 14 days. The browser
receives the token in the URL fragment. Keep it out of query strings, logs,
analytics, and persistent storage. The server binds it to the original market
and conversation. HTTP 200 with `{"ok":true}` acknowledges an accepted message
or its exact replay. The API never returns ticket details. A different
message using the same idempotency key fails with HTTP 409. An unknown,
expired or consumed link cannot create another reply. On an uncertain
transport outcome, retry the same message with the same submission ID.

Lengths in the schemas use ECMAScript UTF-16 code units. As in the original
pack, the `x-*` normalization rules are normative. Standard JSON Schema
validation alone does not apply trimming or count UTF-16 units.

Deploy the CMS schema and parser before enabling the storefront changes.
The existing market allowlist `MAKY_CONTACT_FORM_MARKETS` controls both
forms. Verify the customer reply route before enabling staff to send replies.
