#!/usr/bin/env node
// Is the Slovak withdrawal function really there? The page answers 200 with or without its form, so a
// check of the status alone never notices that a customer has no way to withdraw online.
//
//   node scripts/checks/withdrawal.mjs                                     # https://maky.store
//   node scripts/checks/withdrawal.mjs --origin http://127.0.0.1:3000      # one process, past the proxy
//
// It only reads. It opens the page the way a stranger would, looks for the first step, and never sends
// a notice, not even an empty one. With the settings of the forms transport in the environment it also
// asks the CMS whether it is ready, which tells "switched off here" from "broken there", and with
// REVALIDATE_SECRET it asks the shop itself for confirmed notices the CMS does not have yet. Other
// markets have no online form on purpose and are not looked at.
//
// One line per finding, names and counts only. Exit 0: a customer can start. Exit 1: they cannot, or
// what the CMS says does not match the page. Exit 2: the check itself could not run.
const args = process.argv.slice(2);
const origin = (args[args.indexOf("--origin") + 1 || args.length] ?? "https://maky.store").replace(/\/$/, "");
if (!URL.canParse(origin)) {
	console.error("usage: withdrawal.mjs [--origin https://host]");
	process.exit(2);
}

const PAGE = "/sk/odstupenie-od-zmluvy";
/** The first button of each form. Text a customer sees, so renaming it has to change this line too. */
const FIRST_STEP = { "returns-v3": "Pokračovať na výber", "returns-v2": "Potvrdiť odstúpenie od zmluvy" };
const problems = [];

// A local process is asked for the public host, so that it answers and does not redirect.
const headers = { "x-forwarded-host": "maky.store", "x-forwarded-proto": "https" };
const get = (url, init) =>
	fetch(url, { redirect: "manual", signal: AbortSignal.timeout(20_000), ...init }).catch(() => null);

const response = await get(origin + PAGE, { headers });
const html = response ? await response.text() : "";
// The texts are also in the data for the browser. Only the page itself counts.
const page = html.replace(/<script[\s\S]*?<\/script>/g, "");
const form = Object.keys(FIRST_STEP).find((name) => page.includes(`${FIRST_STEP[name]}</button>`)) ?? null;
if (response?.status !== 200) problems.push(`page-status=${response?.status ?? "none"}`);
if (!form) problems.push("first-step-missing");
if (!page.includes("mailto:info@maky.store")) problems.push("email-way-missing");
if (!page.includes("/odstupenie-od-zmluvy/vzorovy-formular")) problems.push("model-form-missing");

const home = await get(`${origin}/sk/kontakt`, { headers });
if (!home?.ok || !(await home.text()).includes(`${PAGE}`)) problems.push("footer-link-missing");

const { PAYLOAD_CMS_URL, PAYLOAD_CF_ACCESS_CLIENT_ID, PAYLOAD_CF_ACCESS_CLIENT_SECRET } = process.env;
let cms = "not-asked";
if (PAYLOAD_CMS_URL && PAYLOAD_CF_ACCESS_CLIENT_ID && PAYLOAD_CF_ACCESS_CLIENT_SECRET) {
	const answer = await get(new URL("/api/health/ready", PAYLOAD_CMS_URL), {
		headers: {
			"cf-access-client-id": PAYLOAD_CF_ACCESS_CLIENT_ID,
			"cf-access-client-secret": PAYLOAD_CF_ACCESS_CLIENT_SECRET,
		},
	});
	const forms = (await answer?.json().catch(() => null))?.forms;
	const ready = form === "returns-v3" ? forms?.withdrawalNotice?.status : forms?.withdrawal;
	cms = !forms ? "unreachable" : ready === "ready" ? "ready" : "not-ready";
	// Accepted notices that wait for a person: without a confirmation, or with an e-mail nobody knows about.
	for (const [name, count] of Object.entries(forms?.withdrawalAttention ?? {})) {
		if (count > 0) problems.push(`${name}=${count}`);
	}
	if (cms !== "ready") problems.push(`cms-${cms}`);
	else if (!form) problems.push("cms-ready-but-form-missing");
}

let attempts = "not-asked";
if (process.env.REVALIDATE_SECRET) {
	const answer = await get(`${origin}/api/internal/withdrawal-attempts`, {
		headers: { ...headers, authorization: `Bearer ${process.env.REVALIDATE_SECRET}` },
	});
	const report = await answer?.json().catch(() => null);
	// No answer and an unreadable store are not zero.
	attempts = report?.store === "off" ? "off" : report?.counts?.open ?? "unknown";
	if (attempts === "unknown") problems.push("attempts-unknown");
	for (const { problem } of report?.attention ?? []) problems.push(`attempts-${problem}`);
}

console.log(
	`[withdrawal-check] form=${form ?? "missing"} cms=${cms} attempts=${attempts} problems=${
		problems.join(",") || "none"
	}`,
);
process.exitCode = problems.length === 0 ? 0 : 1;
