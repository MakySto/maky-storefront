# MAKY.STORE — Frontend Design System Rules

This file is the persistent contract for design and frontend work on the MAKY.STORE
Next.js storefront. It encodes decisions that are NOT inferable from code. Read it
before any design/UI task.

> Companion reference: `docs/design/storefront-analysis-20260621.md` is the read-only
> audit of the current token/component/i18n state. Read it before token or component work.
>
> Live project state (what is done, what is open, who owns what):
> `docs/storefront-4.5/current-state.md`.

## 1. Project context

MAKY.STORE is a Slovak (sk-SK first) e-commerce storefront built on Saleor + a
Paper/Next.js fork. The first launch scope is Auto-Moto accessories:

- Strešné nosiče (roof racks)
- Strešné boxy (roof boxes)
- Nosiče bicyklov (bike carriers)
- Nosiče lyží (ski carriers)
- Snehové reťaze (snow chains)
- Autochladničky (car fridges)
- Strešné stany (roof tents)
- Poradňa (advice / blog)

Do NOT surface other future categories (workwear, work shoes, hand tools, marketplace
categories) until explicitly requested.
Do NOT promote towbars or electrical kits on the homepage until the business model and
installation partner are confirmed.

## 2. Source of truth (read this first)

- Existing **code** is canonical for the current implementation and the existing
  **OKLCH design tokens**. Never invent a parallel token system (e.g. a new hex system).
  The single canonical token file is `src/styles/brand.css` (Tailwind v4, CSS-first,
  no `tailwind.config.js`).
- **This file (CLAUDE.md) + `docs/design/`** is canonical for design decisions and
  business/messaging rules.
- For **new or significantly changed UI**, a Figma frame OR a written spec is the design
  _intent_. Implement in code, then review.
- The **implemented, validated code** is the final truth.

Practical rule: before changing or "redesigning" any existing component, FIRST read its
real implementation in code. Do not rebuild it from scratch in Figma. Figma mirrors and
documents the current system and is a sketch space for changes.

**Figma mirrors the code; it is not a prerequisite for it.** `src/styles/brand.css` stays the
source of truth and tokens flow code→Figma only: the conversion is OKLCH→sRGB (lossy), so Figma
never becomes the source. The official Figma MCP exposes `use_figma`, which runs Plugin API code
in a file and whose documented scope includes creating variables, components and frames (connection
checked 2026-09-22: Maky-88, Pro, Full seat), so writing to Figma is possible when a task calls
for it. The older route also works: a versioned `design/tokens.json` generated from `brand.css`
and imported with the Tokens Studio plugin at milestone cadence. Implementation does not wait for
either, and a Figma sync is not a reason to order a new audit of the Figma system.

## 3. Delivery workflow

Start with the requested customer or operator outcome and read the relevant existing
implementation. Use the agreed visual/written intent. Show a representative result in the
real application early, before expanding the implementation or its test matrix. A smaller
delivery reduces scope, not quality.

A task to implement or fix an outcome includes the necessary technical decisions, related
code/test changes, targeted validation, commits, pushing the working branch, and a pull
request. Do not require a second approval for an ordinary step or corrective commit inside
that task. A task that includes deployment includes completing deployment and checking its
effect through the established runbook.

Ask the owner only for a missing business decision, material new cost, irreversible external
effect, or work outside the assigned scope. A review-only request does not authorize
unrelated production changes.

Use branches and intermediate commits to preserve work. Coordinate overlapping changes and
one production switch at a time. Choose parallelism according to useful work and actual
capacity, not a fixed agent quota. Report the delivered outcome and its evidence, not only a
count of checks.

## 4. Color semantics (anchored to existing OKLCH tokens)

Use the existing OKLCH tokens as the canonical primitive source. Define a **semantic
layer** on top of them; components must reference semantic tokens, not hardcoded
primitive colors.

Current design semantics:

- **Brown** = MAKY brand — logo, footer, brand navigation, "Všetky kategórie".
- **Amber** = promotions, discounts, benefits, seasonal highlights.
- **Green/teal** = purchase CTA, continue action, confirmed compatibility, positive status.
- **Graphite / dark neutral** = normal price + main text.
- **Red-orange** = sale price and destructive/error attention.
- **Green** = in stock, compatible, positive status.

Hard rules:

- The primary purchase action (add-to-cart / buy) must be a **full, high-contrast**
  button using the purchase-CTA semantic token. It must read as the clear primary action
  on the page.
- Do **NOT** use brown as the primary add-to-cart color.
- One primary-action color per page; everything else gets lower visual weight.
- No hardcoded hex/oklch in components — always go through semantic tokens.

The exact value of the purchase-CTA token can evolve; the rule is the semantic usage,
not a fixed color value.

### 4.1 Token reality & naming (from design analysis 2026-06-21)

The semantic layer mostly **already exists** in `src/styles/brand.css` (`@theme inline`
aliases + `:root` semantics). Treat token work as **extend/normalize**, not "build a new
layer". Concretely:

- **Real names differ from generic vocabulary.** `cta` exists as **`action`**
  (`--action-primary/secondary/ghost`); status `error` exists as **`danger`**
  (`--color-status-danger*`). Use the real names; add thin aliases if a generic name is
  required.
- **`promo` exists** (`--color-promo`, `-bg`, `-border`, `-solid` and `--color-on-promo` in
  `brand.css`). Use it; do not add it a second time.
- **A rename must not break existing usage.** Tailwind v4 generates utilities from token _names_;
  renaming silently kills every existing `bg-action-primary` / `text-danger` usage with
  **no build error** and no type-check (class strings are hand-rolled `cn()` objects, no
  `cva`). When a name has to change, update every consumer in the same change or keep the old
  name as a compatible alias, and check in the real application that the touched components
  still paint.

### 4.2 The shadcn → semantic bridge (landed)

The bridge is in place: `brand.css` maps the shadcn names that the primitives and much of
`account/*`, `pdp/*` and `cart/*` use (`bg-primary`, `text-muted-foreground`, `bg-card`,
`bg-background`, `bg-destructive`, `border-input`, `ring-ring`, …) onto the existing semantics in its
`@theme inline` block (search `--color-primary:`). Do not add it a second time, and do not treat it as
a step that has to come before component work. Its history is in
`docs/design/storefront-analysis-20260621.md` §6.4.

What still matters: under Tailwind v4 an undefined `--color-*` emits **no rule**, so a utility whose
token does not resolve renders colorless while the build stays green (this was the "ghost add-to-cart
button": `bg-primary` with no `--color-primary` → `background-color: rgba(0,0,0,0)`). When a component
uses a token name for the first time, check that it resolves in `brand.css`. When a component that still
carries raw palette literals (`bg-green-50`, `bg-red-50`) is touched, move it to the matching
`status-*` tokens.

### 4.3 Component work

No order of components is prescribed. The primitives are unblocked (§4.2), so a task starts where its
customer outcome is. A change to a shared primitive (`Badge`, `Button`, the price display, …) reaches
every card, PDP block and cart line that composes it, so look at those consumers in the real
application. For the vehicle selector and the compatibility box, read the real fitment implementation
(`src/lib/fitment`) first and build against its data shape, not an invented one.

## 5. Header rules

Keep: logo, large search, account, wishlist/favorites, cart, and "Vybrať vozidlo" as a
prominent CTA.

Do NOT include: a Compare feature, a contact/help box, or a standalone currency dropdown
(currency is tied to channel/route — it is not independently switchable).

Country/language selection may be less prominent (footer or account/settings is
acceptable). Do NOT implement hard IP-based redirects for language/country. A dismissible
"suggest local version" banner is acceptable later.

Desktop category row — priorities (owner, 2026-09-25):

- The catalogue categories come first. "Značky" and "Poradňa" are SECONDARY links: they follow
  the categories and are the first to give way when the row is short of width. Never make them
  mandatory in the row again, and never let a selling category disappear to keep them in view.
- They must stay reachable at every width: the "Všetky kategórie" menu, the phone menu and the
  homepage carry them.
- The row measures its own width (wrap-and-clip, `NavOverflowRow`); no link may run under the
  vehicle button, and a hidden link leaves the tab order (`inert`).

## 6. Homepage rules

Focus on the current Auto-Moto launch scope.

- Do NOT show free-shipping claims anywhere.
- Do NOT render empty product sections with English placeholders. Hide empty sections or
  use Slovak localized empty states.
- Hero copy must speak to customer benefits, not internal/founder metrics (no
  "13 markets / 4 suppliers" framing).

Consumer-facing homepage brands (for now): Thule, Nordrive, Menabo, Yakima, Peruzzo,
Pro-USER, Spinder, Green Valley, SnowDrive, DAC.
Do NOT show Cruz, HAK-SYSTEM, GALIA, ORIS or JAEGER on the homepage until explicitly
approved.

## 7. Product card rules

Cards must be more informative than generic cards. Where data exists, show: brand,
product type/category, availability, price (using price tokens), a short benefit, and
compatibility status.

Compatibility badge states:

- "Overená kompatibilita" — when fit with the selected vehicle is confirmed.
- "Vyberte vozidlo" — when no vehicle is selected and the product is vehicle-specific.
- "Univerzálny produkt" — for universal products.

For roof-rack bundles, communicate the set as the product data shows it: what CFM documents it to
contain ("Obsahuje: priečniky, pätky, montážny kit", `completeSet.includes`). The badge "Kompletná
zostava" is worn only where that data names the bars, the feet AND the fitting kit. No rule about how
a system is packed is assumed: whether a kit comes with its feet differs from one system to the next,
so "bars + kit" is not read as complete and "bars + feet" is not read as incomplete. A set documented
any other way, or not documented, wears no badge and is not called incomplete: absence is silence,
never a claim. Documents that disagree about one product say nothing (`lib/fitment/set-contents.ts`),
and a listing card reads the same rows by the same rule (`lib/fitment/set-facts.ts`): a held or
disputed row never speaks for the set. A new composition counts as complete when CFM documents it in
the export, not when the storefront infers it.

## 8. Product detail (PDP) rules

Compatibility must be visible **near the purchase CTA**, not buried in the description.

States:

- Vehicle selected + compatible → "Overená kompatibilita" with the selected vehicle
  (e.g. brand / model / generation / year).
- No vehicle selected → "Overiť kompatibilitu s vaším vozidlom" + a button to select
  the vehicle.
- Vehicle selected + incompatible → a clear warning + a link to compatible products.
- Universal product → universal-product status.

The selected vehicle must persist across the visit (set once, reused on listing + PDP).
Highlight manuals/PDFs on the product page where available (not on the homepage).

## 9. Shipping / returns / warranty — storefront messaging

Shipping:

- Shipping is via Slovenská pošta and FedEx, as `/sk/doprava-a-platba` states (owner
  confirmed 2026-09-22).
- Shipping price depends on product size, weight and destination; say that it is calculated
  at checkout — "Cenu vypočítame v pokladni" (short) / "Cena dopravy sa vypočíta v pokladni".
  The earlier "cenu uvidíte v košíku" was untrue: the cart shows "Vypočíta sa v pokladni" until
  a delivery is chosen (owner, 2026-09-25). Every locale says the same.
- Do NOT claim free shipping unless explicitly implemented for specific products or
  campaigns.

Returns:

- The withdrawal period is **14 days**; registered customers who place the order while
  signed in get an extended **30 days** — exactly as `/sk/reklamacie-a-vratenie` states.
  Never present 30 days as unconditional. Structured data uses 14 (owner, 2026-09-22).
- Do NOT hardcode return-shipping-cost wording into badges/trust-lines until the policy
  per shipping class is confirmed. For oversized goods use cautious wording and link to
  a detailed returns page.

Warranty:

- Standard warranty is 2 years unless a product-specific warranty is confirmed.
- Confirmed (owner, 2026-10-05): the PRO-USER car fridges (CoolZ) carry **3 years**. The line under the
  buy button follows the product's own `warranty_years` for the fridge template only (`warrantyRef` in
  `src/lib/product-templates.ts`, `extendedWarrantyYears`): 3 to 10 whole years print "Záruka N roky /
  Na tento produkt", anything else keeps "Záruka 2 roky / Na tovar podľa zákona" (CoolZ Power TK20414
  holds 2). Another template gets the longer line only when the owner says so, and the statutory words
  are never printed beside a figure that is not the statute's.

Operating-entity details (legal name, address, IČO, DIČ, register entry, SOI as the
supervisory authority): the entity is now **MAKY.STORE s. r. o.** These live on
`/kontakt`, `/obchodne-podmienky` and `/reklamacie-a-vratenie`, NOT in the footer —
Marek removed the footer block on 2026-07-29 as visual noise. The footer must keep
linking `/kontakt` and `/obchodne-podmienky` from every page; that link path is what
satisfies "easily, directly and permanently accessible" under zákon 22/2004 and
Directive 2000/31/EC Art. 5. **Do not reintroduce the footer block, and do not remove
those two links without moving the details somewhere equally reachable.**

## 10. Task scope and integrations

An assigned storefront feature or fix may include necessary changes to GraphQL, cart,
checkout, CFM/Payload consumers, routing, locale handling, tests and related configuration.
These are not separately forbidden merely because they cross a file or module boundary.
Preserve each system's data ownership and coordinate with the current implementer when work
overlaps.

Use appropriate development, sandbox or VPS access for the task. Do not mistake a missing
capability for a permanent policy restriction. Production activation and genuine business
effects must be part of the assigned scope; they are not incidental side effects of a
preview or a general review.

Resolve routine engineering choices yourself. A dependency is not prohibited by category,
but must serve the requested result without unnecessary complexity, material unapproved cost
or license conflict.

Do not copy XStore code or assets. XStore remains a layout/UX reference only.

## 10.1 The repository is a public fork — a leaked secret can never be unleaked

`MakySto/maky-storefront` is **public**, because it is a **fork of `saleor/storefront`** and a fork
of a public repo is created public. Nobody chose this; it was never noticed. Audited clean
2026-08-07 (gitleaks over all 299 commits and all 34 refs: no credential has ever been committed).

The rule that follows is absolute, and it is stronger here than for an ordinary public repo:

**Never let a credential reach a commit. If one ever does, the only remedy is to REVOKE AND ROTATE
it — immediately, before anything else.**

Deleting the branch does not help. Rewriting history does not help. Deleting our fork does not
help. Making the repo private does not help, and in any case GitHub will not let a fork be made
private at all. In a fork network a commit pushed to any repo in the network stays reachable by its
SHA from every other repo in that network, permanently. The object lives in the network, not in our
copy of it.

Practical consequences:

- `.env` is gitignored and has never been tracked. Keep it that way. Real values belong in
  `/opt/storefront/.env`, never in a file git can see, and never in a doc or a commit message.
- Secret **names** in code and tests are fine — values are not. Test fixtures must be obvious
  fakes (`"rotated-secret"`), never a real value "just for the test".
- Going private is a migration, not a toggle: a new private repo, push the content, repoint the
  remote and the deploy path, delete the fork. Treat it as a planned operation, never as a fix for
  a leak that already happened.

## 11. Verification proportional to the change

Use relevant existing tests and add regression coverage for the behavior being changed. Type
checks, lint, integration builds, locale parity, accessibility checks and wider suites are
selected by the impact of the change. An inexpensive existing suite may run in full; shared
behavior needs broader coverage than an isolated copy or spacing change.

Exercise the decisive user/data path early. Inspect UI in the real application on desktop
and mobile. A fixture preview is not proof of a producer-to-storefront integration; a loaded
hash is not proof of updated HTML. Check the actual output that matters to the task.

Reuse evidence when its code, inputs and environment remain relevant. Do not regenerate
unchanged artifacts, repeat complete audits, or ask multiple reviewers to rerun the same
commands merely to increase confidence without a specific concern. Do not weaken or skip
failing tests just to get a green result.

Finish when the agreed outcome is demonstrated and relevant regressions are addressed. A
specific unresolved defect can justify more verification. A speculative unrelated concern
does not block this delivery; record it separately.

Facts that decide what a check proves (not a checklist to run every time):

- **Locale parity.** When copy changes, all 12 message files must stay structurally parallel: the
  invariant is that they are identical (missing 0 / extra 0), not a fixed count (it drifts as keys are
  added or removed; en-GB/gb-gbp market removed 2026-07-20). next-intl is NOT type-augmented, so a
  missing key fails silently at runtime, not at build. Parity script:
  ```bash
  node -e 'const fs=require("fs");function flat(o,p=""){let r=[];for(const k of Object.keys(o)){const key=p?p+"."+k:k;o[k]&&typeof o[k]=="object"&&!Array.isArray(o[k])?r=r.concat(flat(o[k],key)):r.push(key)}return r}const d="src/i18n/messages/",L=["cs-CZ","de-AT","de-DE","en-CA","en-US","es-ES","fr-FR","hu-HU","it-IT","pl-PL","ro-RO","sk-SK"],ref=new Set(flat(JSON.parse(fs.readFileSync(d+"en-US.json"))));for(const l of L){const k=new Set(flat(JSON.parse(fs.readFileSync(d+l+".json"))));console.log(l,"missing",[...ref].filter(x=>!k.has(x)),"extra",[...k].filter(x=>!ref.has(x)))}'
  ```
- **Light only.** Dark mode is NOT wired: there is no `.dark` block and `color-scheme: light` is
  hardcoded, so any `dark:` variant in a component is dead. Do not rely on or add `dark:` variants
  until dark mode is intentionally introduced.
- **A passing `next build` does NOT certify token correctness.** Tailwind v4 silently emits nothing
  for an undefined `--color-*`; a colorless utility passes the build. Look at the touched components in
  the real application to see that they paint (§4.2).
- **A test owns its clock.** A committed dataset or fixture that carries a date the code compares with
  `Date.now()` (`generatedAt` with `validity.staleAfterDays`, `validUntil`) expires on a calendar day, and
  `deploy-production.sh` runs the whole suite on the box before every deploy: a test that asks the real clock
  goes red on that day and no deploy goes out. It happened on 2026-10-06 20:36 UTC, when the pilot's thirty
  days ran out under `pilot.test.ts`. Pass `now` to the resolver, or generate the date from the clock the code
  reads. To look for the next one, run the suite with `Date.now()`, `new Date()` and `performance.timeOrigin`
  moved to a few dates over the coming years (a throwaway vitest setup file that offsets them): whatever goes
  red is a clock dependence. The live fitment dataset has its own date, `staleAfter` in `/api/fitment/status`.
- Commits follow the project's established commit-hook convention (husky + lint-staged).

## 12. Token system — current state (from design analysis 2026-06-21)

Ground truth captured by `docs/design/storefront-analysis-20260621.md`:

- **Canonical source:** `src/styles/brand.css`. Tailwind v4 CSS-first; layers
  are `@theme` primitives (OKLCH, ~51 tokens: copper/forest/sand/gray + red/amber/blue),
  `@theme inline` semantic aliases, `:root` semantic tokens (var()-chained to primitives),
  `@layer base`.
- **Already complete semantic categories:** surface, text, border, price, status
  (success/warning/danger/info), action (=cta), promo, plus component/z-index/control/disabled/
  focus/motion tokens.
- **Gaps:** `brand` (only via primitives), `error` alias (use `danger`), `overlay`/scrim
  (hardcoded). `promo` and the shadcn vocabulary have since landed (§4.1, §4.2).
- **Two distinct issues — do not conflate:** (a) a token name that is _used-but-undefined_
  renders colorless and has to be defined or mapped (the shadcn names were this and are now
  mapped); (b) `status-*` tokens are _defined-but-unused_ in places → fine, migrate raw palette
  literals to them when a component is touched.
- **Stale/misleading:** `src/styles/README.md` describes a hex `--background`/`.dark`
  system that does not exist in `brand.css`; `src/app/api/og/route.tsx` ships those stale
  hex values (Satori can't read CSS vars). Reconcile before declaring "code canonical".

## 13. Build / deploy safety (ops)

Production `maky.store` is served by **PM2** process `maky-storefront` (`npm start` =
`next start -p 3000`, cwd `/opt/storefront`), proxied by nginx
(`/etc/nginx/conf.d/storefront.conf` → `proxy_pass 127.0.0.1:3000`; once nginx has been
prepared for the bridge flow, §13.2.1, that line names the group `maky_storefront` instead). It serves the
on-disk `.next` build. `maky-smtp-app` is a **separate** PM2 process on the same box and
carries transactional e-mail — never stop, restart or include it in a deploy.

### 13.1 The one rule

**NEVER run `pnpm build` / `next build` in `/opt/storefront` while the PM2
`maky-storefront` process is running** — not to deploy, and not "just to measure
something". The build replaces the hashed chunks on disk while the live `next start`
keeps serving HTML that references the old, now-deleted hashes. Every `/_next/static/*`
request 404s, so the site answers **HTTP 200 and renders unstyled**. Confirmed twice:
2026-06-21, and again 2026-08-01 when an agent ran a build to measure peak memory.

This is not a memory problem and no amount of RAM fixes it — `pnpm build` peaks at
~988 MB on a 15 GiB box. The failure is about _replacing files under a running server_.

It is also invisible to every uptime check that only looks at status codes. An external
monitor on `/sk` must use a **keyword check**, not HTTP 200.

The deploy script keeps this rule by never building there: it builds in a scratch tree
(`/opt/storefront-build`, §13.2), so the live `.next` is only ever replaced while the process
that served it is stopped.

### 13.1.1 A command that changes production must show its effect

A script is fine; the deploy itself runs as one (§13.2). What a script must not do is hide what it
changes or get around a refusal. Before it runs, its effect, its scope (which paths, which processes,
which data) and the permissions it runs with must be clear from the command and the file it runs, and
it is never used to take a step that a permission rule or a hook has already refused. If a rule refuses
a step you are entitled to take, deal with that rule or ask for the permission; a different wrapper
around the same step is not the permission.

Why this exists: on 2026-09-21 a long catalogue run was started as
`setsid nohup bash /tmp/.../step13_2_second.sh`. No prompt appeared because the permission rule matched
the wrapper and not what was inside it, the run took the box to load 40 with swap full, and `setsid` had
detached it from the one session that was watching it. What went wrong was an effect nobody had agreed
to, hidden in a file, and a long run nobody could see.

A run too long to sit in the foreground stays in front of a session that watches it, or it becomes a
systemd unit with `MemoryMax` and no swap, installed and started by a human. It is not detached with
`setsid` or `nohup`.

Routine diagnostics (logs, status, `--dry-run`, the smoke test in §13.5) and a rollback inside an
assigned deploy (§13.3) need no further go-ahead.

### 13.2 Production deploy — run the script, not the steps

```bash
cd /opt/storefront
./scripts/ops/deploy-production.sh --dry-run                    # preflight, the plan; changes nothing live or tracked
./scripts/ops/deploy-production.sh --rehearse                   # build aside, gate it on a spare port, switch nothing
./scripts/ops/deploy-production.sh -m "why this is going out"   # the deploy
```

Manual deploys are forbidden. The script exists because the order of the steps is what
makes them safe, and five steps in the wrong order is exactly what an agent or a tired
human gets wrong at 23:00.

**The build is made beside the live site, never under it.** The script exports `HEAD`
(`git archive`) into a scratch tree, `/opt/storefront-build`, copies `node_modules` and `.env`
into it and builds there at `nice -n 10`. `maky-storefront` keeps serving for the whole build, and
nothing writes to the `.next` it serves, so §13.1 is never in play. It then switches in one of
three ways (`--mode`, default `auto`):

| mode      | what customers meet                                                 | needs                                 |
| --------- | ------------------------------------------------------------------- | ------------------------------------- |
| `bridge`  | no gap: they are served by a verified copy while the live one swaps | nginx prepared once (§13.2.1)         |
| `restart` | a gap of the few seconds the server takes to boot                   | nothing                               |
| `classic` | 3 to 4 minutes of 502: stop, build in place, start (the old flow)   | nothing — the emergency fallback only |

`auto` is `bridge` when nginx has been prepared and `restart` otherwise; `--dry-run` says which and why.

The bridge flow, in this order:

```
lock        flock — Claude, Codex and a human share this box; two deploys must not race
preflight   memory, disk (refuses below 10 GB, warns below 20 GB: §13.3.1), clean tree, the GraphQL
            types of this commit generated and then the tests, current BUILD_ID + its sha,
            NEXT_OUTPUT unset, sudo, PM2 app, nginx state (canonical-only), spare port free
secrets     copy the keys other systems issue from AWS SSM into .env (§13.9) — warn-only
scratch     /opt/storefront-build: git archive HEAD, node_modules, .env
build       pnpm build there; the log is teed to a file; the finished build must carry its own
            path only in required-server-files (§13.8)
metadata    write .next/MAKY_DEPLOY_META (git sha, build id, timestamp); keep a clean copy of .next
            without cache/turbopack (the build's compile cache, which `next start` never reads)
bridge      the same build on 127.0.0.1:3100 as a second PM2 app, maky-storefront-bridge, started
            like the live process (`next start -p 3100`, no `-H`, see §13.2.1) in a clean
            environment, logging to files of this run (/tmp/maky-deploy-<UTC>.log.bridge-out
            and .bridge-err, which stay); no sitemap warm-up on it, its Saleor queue what .env says
            (see below); the whole gate runs on it while nobody is sent there, except that of the
            sitemap it reads the index and one shard
show        what the gate cannot see, read from the bridge before anyone is sent to it: the category
            list it read from Saleor (`[live-categories] … loaded=yes`, when the build has the
            module) and the catalogue release it took from CFM (`/api/catalog/status` shows what
            the live process shows, or newer) — see "What the bridge has to show" below
flip        nginx-upstream.sh set bridge-primary: nginx -t, graceful reload, a request through
            nginx's loopback listener must be answered by the bridge; then the public path too
swap        wait for the requests the live process holds, pm2 stop maky-storefront,
            sudo mv -T .next → rollbacks/.next.rollback-<prev-sha>-<prev-BUILD_ID>-<UTC>,
            the clean copy → .next, the optimised images of the displaced build → .next/cache/images
            (see below), register maky-storefront afresh (pm2 delete, then pm2 start from
            a clean environment, see §13.2.1), wait for the port to answer, say what it was started with
images      one image asked of the live process and waited for, up to IMAGE_INDEX_WAIT_S: Next reads the
            whole image cache it finds before it answers its first image — warn only
gate        127.0.0.1:3000 — the same gate as on the bridge, now on the live process: of the sitemap
            the index and one shard
release     customers stay on the bridge until the live process serves the catalogue release the
            bridge serves, up to CATALOG_PARITY_WAIT_S — warn only
back        nginx-upstream.sh set canonical-only: customers back on the live process, the bridge up
            and idle until the commit point
sitemap     every sitemap shard and the floor `MIN_SITEMAP_URLS`, read on the live process with
            customers on it; a failure puts them on the bridge again before the old build goes back
─────────── the commit point ────────────────────────────────────────────────────
types       the GraphQL types the build generated go into /opt/storefront/src, so the checkout holds
            what the live build was made from (build output, ignored by git)
bridge off  wait for the bridge's requests, pm2 delete the bridge, remove the scratch tree
verify      nginx via --resolve, then the public URL — retried, warn only; the live process's own
            category read-back
slim        take what the old server wrote while it ran out of the snapshot just made (§13.3.1)
log         append a block to /opt/DEPLOYMENTS.log, with what customers saw during the switch, the
            size of the snapshot and the free disk
prune       keep the newest 2 snapshots plus any pinned with a sidecar .keep
```

`restart` is the same without the bridge and the two nginx steps: the finished build is swapped in
and the gap is the stop-to-answer in the middle. `classic` is the original sequence: stop, snapshot,
build in place, start, gate. In all three the live process is started by registering it afresh (§13.2.1),
the build that goes live is made without `cache/turbopack` and takes over the optimised images of the build it
displaces, and the snapshot is slimmed after the commit point, never before it, so a rollback restores it as it
was moved, with those images back in it (§13.3.1).

**What the bridge has to show before customers are sent to it.** The gate looks at pages and files.
Two things it cannot see are decided by the environment the process starts in, and the bridge starts
clean (`env -i`), so both are read back from the bridge itself, in the files its own log goes to:

- **The category list.** At boot the server reads the category list from Saleor and prints one line,
  `[live-categories] floor=30 live=0 refused=0 loaded=yes` (storefront PR #28; a build without
  `src/lib/live-categories.ts` is not asked). `no Saleor endpoint configured` means
  `NEXT_PUBLIC_SALEOR_API_URL` did not reach the process (`.env`), and `loaded=no` is a Saleor that did
  not answer within the few seconds boot waits for it: the build's own 30 categories still answer, so
  nobody would see a fault, but it is not the list the deploy meant to ship. The check nudges the
  server's retry with a request and accepts `loaded=no` followed by `Saleor answered again`, for up to
  `CATEGORIES_WAIT_S` (45). `refused=N` is reported, not failed: Saleor holds N categories the server
  will not route at the root, and the log names them.
- **The catalogue release.** CFM publishes the catalogue text per market and the fitment dataset
  through a release manifest, and each process takes the files in the background after boot, from its
  cache and then from the network (SYNC-1). CFM calls a release adopted only when every expected
  live process reports the same file on `/api/catalog/status`; the bridge is not one of them (its PM2
  name differs), but customers are on it while the live process swaps and passes the gate (182 s on the
  first deploy, 2026-10-06). So before they are sent there it has to
  serve what the live process serves from the manifest, or newer, for each market and for fitment,
  for up to `CATALOG_PARITY_WAIT_S` (90). A bridge that does not follow the manifest at all while the
  live process does (`MAKY_RELEASE_MANIFEST_URL` missing from its environment) fails at once, since
  waiting cannot fix it. A live process that serves no status, or serves the manifest as off, leaves
  nothing to compare. After the swap the same comparison runs the other way round and only warns:
  the live process on the new build is given the same time to catch up before customers go back to it.

Either failing is a failure before anyone was moved: the bridge and the scratch tree go, and the live
process was never touched. What the bridge wrote is the evidence, so its log files stay and the exit
handler prints their names and their last lines. A process that does not answer the readiness probe is
reported with what it did answer, first probe and last (the code, where a redirect points, a transfer that was
cut off, or no connection at all), and a bridge also with its state as PM2 sees it, whether its port takes
connections and the headers of one more request: the first `--rehearse` on the box ended on "did not answer
within 120s" and nothing else, and the cause was a redirect to itself. `--rehearse` runs both. The live process's
own category read-back is a post-commit step like the market-state read-back (exit `75` names it).

**The bridge does not walk the catalogue, and customers do not wait on it for the live process's walk.**
Both processes read the same Saleor, and while the bridge boots and is gated every customer is still on the
live process. Measured on the deploy of PR 160 + 161 (2026-11-27, about 29 minutes): the box's CPU was not the
limit (load at most 1.21 on 4 cores), Saleor was. Two queues of 6 slots put up to 12 queries on it at once, and
the bridge's sitemap warm-up walked the catalogue of all twelve markets for 684 s: 59 product-presence deadlines
on the live site in that window, 25 of them starved in the queue, and 19 answers 503 to crawlers while the bridge
warmed its categories. So the deploy registers the bridge with `MAKY_SITEMAP_PREWARM=0` over `.env`
(`BRIDGE_SITEMAP_PREWARM`; in the clean environment, where it wins, because Next does not overwrite a variable
that is already set) and the live process without it. A crawler that asks the bridge for a product shard walks
that market on demand, as on any process.

**The gate warms the home page's first photo, and that never decides a deploy.** A process that starts with
an empty image cache (`.next/cache/images`: the bridge always, the live process when it could not take the images
of the displaced build over, next paragraph) makes its first visitor of the home page wait for the photo to be
encoded: 576 ms against 388 on a phone and 760 against 300 on a desktop, measured locally for PR 194. When the gate
has passed the home page, `scripts/ops/warm-home-hero.py` reads from that same HTML the photo the page itself
preloads and asks the process under the gate for its 1200 and 1920 pixel AVIF, on loopback only and for nothing but a
`/_next/image` of `cdn.maky.store` or `cms-media.maky.store`. It runs on the bridge and again on the live process.
It is a courtesy and not a check: an image that fails is reported (`[hero] 1200w skipped`),
one that does not answer costs three seconds and the second is not asked for (`[hero] 1200w unavailable`), and
anything longer is cut off after six seconds with the warning `optional hero image warm-up skipped`. None of them
stops the gate. `MAKY_HERO_PREWARM=0` leaves the step out for one run. It warms two sizes of one photo of the
Slovak home page, which is all the bridge has; every other image is the next paragraph's.

**The gate asks for a picture in every width** (`gate_images`, 2027-01-01). Pages and their scripts can all answer 200
while no picture does: that is what the rollback of 2027-01-01 left live for six minutes. So on the bridge and again on
the live process one small picture of our own (`IMAGE_INDEX_PROBE`, no other host involved) is asked for in every width
the gated pages name and in all fifteen the shop has ever offered (`IMAGE_WIDTHS_EVER`), because open pages and Google
Images keep the old ones. Each has to be a picture, at once or after one redirect (`src/lib/retired-image-widths.ts`);
width 100, which was never offered, has to be a 400. A width that is retired stays in that list and gets its redirect. A
restored build is asked the same about the widths of its own home page before customers go back to it: refused, they stay
on the bridge and the run ends with `71` and what to check out. A process that is still indexing its image cache answers
none for a while; that is a warning and never a rollback.

**The optimised images go from the displaced build into the new one.** Until this was added every deploy started
the live process without them, so every image of every market was fetched and encoded again on its first request,
AVIF first, for hours. An entry of `.next/cache/images` is named after the image's address, width, quality and
format (and the cache format of the Next that wrote it), not after the build: on Next 16.5.3 the four images one
build's server had made were answered by another build as cache hits with the same ETag, 0.002 s where the first
server had needed 0.08 to 0.69 s (two local builds, 2026-12-19). So in the swap, with the old process stopped and
the new one not yet started, the deploy moves `cache/images` out of the snapshot it has just made into the new
`.next` (`carry_image_cache`; a rename, never a copy). Four limits, each of them the old behaviour:

- Only `cache/images`. The rest of the build's cache stays as the build made it (the last paragraph of this section).
- Only between two builds of the same Next (`.next/diagnostics/framework.json` of both). After a Next upgrade the
  images stay with the snapshot and the process starts without them: what another version makes of these files is
  not known, and a file it cannot read would never be evicted.
- No more than `IMAGE_CARRY_MAX` (100 000) of them. With more, the images stay with the snapshot and the process starts
  without them. On 2027-01-01 the cache had grown to 408 301 images (5.6 GB) under the cap of 3 GiB and the new build
  was the first with a cap of 512 MiB: the process read them for four and a half minutes and then deleted most of them
  at once, on the four threads its pages need too. No image within 360 s, then no answer from `/sk/products`, and the
  deploy rolled back. Whoever lowers the cap again empties the cache first.
- `CARRY_IMAGE_CACHE=0` starts without them for one run. That is also how a deploy still clears an image that was
  replaced under the same address: an entry is fresh for as long as its source allows and four hours at least
  (`max-age=14400` on the images of `cdn.maky.store`, 30 days on local files, read on the live site 2026-12-19), is
  then answered once more and fetched again behind that answer, and is encoded again only when the source changed
  (read in `image-optimizer.js`, not timed). A deploy used to cut that short by accident; now it is as on a process
  that was never restarted.

What it costs is the index. At its first `/_next/image` request a process reads every file of the image cache it
finds, one after another, and answers no image before it has (`image-optimizer.js`, `initCacheEntries`, behind
`getOrInitDiskLRU`). Measured with Next 16.5.3 on a made-up cache, on a cloud machine and not on the box: 863 MB in
24 529 files (the size the box had after 2.4 days) kept the first image 5.0 s with the files in memory and 8.1 s
read from disk; 3 GB in 85 000 files (the cap) 15.8 and 26.7 s. An empty cache adds nothing. Only images wait:
while the 3 GB were read, a public file, `robots.txt` and a build chunk were answered in 1 to 25 ms. So after the start the deploy asks the live process for one small local image
itself (`IMAGE_INDEX_PROBE`) and waits for the answer, up to `IMAGE_INDEX_WAIT_S` (120): in the bridge flow
customers are still on the bridge, which has no such index to build, and come back to a process whose images
answer. `restart` and `classic` have nobody else to serve them, so there the first images after the start wait
those seconds, where before they were each encoded again. The step reports and never fails (`=== image cache ===`:
how many images, how many MB, after how many seconds the answer came; a process that does not answer in time gets a
warning and the deploy goes on), and the log block carries it as `images:`.

**A plain `pm2 restart` pays the same index**, and did before this was added: the image cache stays where it is
on a restart, so the first image after one waits those seconds too. That is Next's doing, not the deploy's.

A rollback puts them back: before the old build is restored, `cache/images` goes from the new `.next` into the
snapshot again (`return_image_cache`), with whatever the new process added to it in the meantime, which is the
same kind of file. If either move fails the process concerned starts without images and nothing else changes. The
bridge never has them: two processes that each evict from one directory by their own count would not keep to the cap.

The bridge's Saleor queue is what `.env` says, as the live process's (`BRIDGE_SALEOR_MAX_CONCURRENT` empty). PR 164
gave it 3 slots and the deploy of PR 165 ran it with 4 (2026-11-28): customers on the bridge met 281 and 288
product-presence deadlines starved in its queue, and with 4 crawlers got 213 answers 503. A number in
`BRIDGE_SALEOR_MAX_CONCURRENT` gives the bridge that queue for one run. The deploy reads the queue back from the
bridge's own `[saleor-queue] max_concurrent=N` boot line, says it, and warns when it differs from a number given.

The gate on the bridge reads the sitemap index and one shard, the product shard of the smoke market that the
representative PDP is taken from anyway (`BRIDGE_SITEMAP_GATE=index`; `full` reads every shard there too), and so
does the gate on the live process after the swap. Every shard and the floor wait for the live process's own
catalogue walk (902 s on the deploy of PR 164), and with customers held on the bridge for it they were there 18 to
19.5 minutes (PR 164 and PR 165) where the swap and the page gate take a few. So customers go back to the live
process once its pages, the index and one shard have passed and it serves the bridge's catalogue release; then
every shard and the floor are read on it, with customers on it and the bridge standing by, still before the commit
point (`LIVE_FULL_SITEMAP=after-handback`; `behind-bridge` is the order of PR 164). A sitemap that is short or
broken there still rolls back: customers go onto the bridge again (it serves the new build and is still up), the
old build is put back and they return to it. If nginx will not put them on the bridge, the restore goes ahead with
the gap of a restart. If nginx will not take them back at the hand-back, they stay on the bridge while the sitemap
is read, and the hand-back is tried again after the commit point (exit `75` if it still refuses). A rehearsal reads
one shard. The output says what the bridge was given and the queue it runs, and `/opt/DEPLOYMENTS.log` carries
`bridge:`, `window:` (how long customers were on the bridge) and `took:` (seconds from the start of the run).

**Everything before the gate rolls back on failure. Nothing after it does.** Until nginx points at
the bridge a failure changes nothing a customer can see: the bridge and the scratch tree are removed
and the live process was never touched. After it, a failure puts the snapshot back, starts the live
process on its old build and only then moves customers back — in that order, so nobody is moved onto
a process that is not up. Customers who are already back on the live process (while every sitemap shard is
read) go onto the bridge first. If the live process cannot be brought back, customers stay on the verified
bridge and the message says so and what to run (§13.2.1). Once the artifact is serving correctly on
`127.0.0.1:3000` it stays: a failed log write, a pruning error, a network blip on the public check or
nginx refusing to take customers back from the bridge is a post-deploy problem, not a reason to
throw away a verified build. The script exits `75` and names the step.

Only the artifact's own behaviour is in the rollback gate. If nginx or public DNS is broken,
swapping the build back does not fix it, so those checks report and do not revert. Exit codes: `0`
deployed, `1` failed and rolled back, `70` internal state error, `71` the deploy failed **and** the
restore failed (the site may be down; in bridge mode it may instead be running on the bridge, and
the message says which), `75` deployed but a post-deploy step failed.

**What customers met is measured, not claimed.** From just before the first step that could affect
them to just after the last, one request every 0.5 s goes through nginx's loopback listener (bridge)
or `LOCAL_URL` (the other flows). The output and `/opt/DEPLOYMENTS.log` carry the result as
"N of M probe requests failed", with the longest failing stretch when there is one.

Budget: the build time (a few minutes of waiting for whoever runs it, none for customers), then
the switching, during which customers are on the bridge. Measured on the first bridge deploy
(2026-10-06): 7 min 24 s from start to exit, of which `maky-storefront` itself was swapped in 182 s
behind the bridge, and 0 of 331 probe requests failed. `restart` costs customers the few seconds of
the swap, `classic` the old 3 to 4 minutes (197 to 206 s of 502 measured before the bridge).

`--rehearse` is the dress rehearsal: it builds aside, runs the build on the spare port, passes it
through the whole gate and removes everything again. It switches nothing and touches neither the
live process, nor nginx, nor the deployment log. Run it first on a box that has never done a bridge
deploy, and after anything that changes the build or its dependencies.

Two deliberate omissions. There is **no `--allow-dirty`**: a deploy from an uncommitted
tree would write a `git_sha` into `MAKY_DEPLOY_META` that does not describe what was
built, which defeats the point of recording it. Commit first, even for a hotfix. And
preflight demands ~10 GB of free memory — the build itself peaks under 1 GB, so this is
really an interlock against deploying while an agent is holding several gigabytes. Override
it per-run (`MIN_FREE_MEM_MB=6144 ./scripts/ops/deploy-production.sh`) rather than lowering
the default, until a real cgroup `memory.peak` has been measured across a few deploys.

**The preflight generates the GraphQL types of the commit before it tests it.** The generated types
(`src/gql`, `src/checkout/graphql/generated`) are ignored build output, so the checkout holds those of the
commit that is live. A commit with a new or changed `.graphql` document was therefore tested against types
that do not have it, and vitest does not name the cause: the document is `undefined`, and before the deploy of
PR 192 (2026-12-19) 25 tests of `page.metadata.test.ts` failed with "Cannot read properties of undefined
(reading 'toString')". The same had happened with PR 170 (2026-12-01); both times somebody ran
`pnpm run generate:all` in `/opt/storefront` by hand first. The preflight now runs it itself, before the tests
and in every mode, against the Saleor `.env` names, which is how `prebuild` generates them for the build a few
minutes later. If it fails the deploy stops there, with the last lines of the codegen and the log
(`/tmp/maky-deploy-<UTC>.log.types`): a document Saleor refuses is found before anything is built. A dry run
and a rehearsal therefore write those two directories, and nothing else that is live or tracked; no running
process reads them (the server serves `.next`). How long the step takes on the box is not measured.

**A new build starts with a cold `.next/cache`.** That is load-bearing, not hygiene: on the CMS
pilot cutover a warm `fetch-cache` baked a pre-cleanup CMS document into the build and shipped a
duplicated company block. Content changes in the CMS must precede the build, and the build must not
inherit the old fetch cache. The scratch tree starts empty, so it does not.

### 13.2.1 The bridge: nginx, prepared once

`proxy_pass 127.0.0.1:3000` names one address, so nginx has to be prepared once before the bridge
flow can run. `scripts/ops/nginx-upstream.sh` does it and owns everything nginx-related afterwards:

```bash
./scripts/ops/nginx-upstream.sh status             # absent, canonical-only or bridge-primary
./scripts/ops/nginx-upstream.sh setup              # dry run: the diff and the new file, changes nothing
./scripts/ops/nginx-upstream.sh setup --apply      # backs storefront.conf up, installs, nginx -t, reload, checks
```

`setup --apply` edits `/etc/nginx` once, so it belongs to rolling this procedure out and is not run
casually. It is reversible: `revert --apply` puts the backed-up `storefront.conf` back and removes
the managed file.

What it installs: `storefront.conf` changes in one line, to `proxy_pass http://maky_storefront;`, and
`/etc/nginx/conf.d/maky-storefront-upstream.conf` holds the group `maky_storefront` plus a
loopback-only listener (`127.0.0.1:3199`) that goes through the same group and answers with
`X-Maky-Upstream`, so the deploy can see which process a request reached. The group has two states:

```
canonical-only   server 127.0.0.1:3000;                           the resting state: what nginx did before
bridge-primary   server 127.0.0.1:3100;
                 server 127.0.0.1:3000 backup;                    the window while the live process swaps
```

The `backup` line is the safety net: if the bridge dies while it is in front, nginx falls back to the
live process by itself. Every change is `nginx -t`, a graceful reload (a request already in flight
finishes on the process that took it), and then a request through the loopback listener that must be
answered `200` by the process the new state names. If any of it fails the previous file is put back
and the tool says whether it could prove that (exit `1`) or that nginx may be in an unknown state (exit `2`).

By hand, which is for recovery only (a deploy does all of it):

```bash
./scripts/ops/nginx-upstream.sh set canonical-only    # customers back on the live process; also the repair for a
                                                      # run that died between writing the file and the reload
./scripts/ops/nginx-upstream.sh set bridge-primary
./scripts/ops/nginx-upstream.sh revert --apply        # the original storefront.conf, the managed file removed
```

A deploy refuses to start while nginx says `bridge-primary`: an earlier one did not finish. Two
recoveries are printed by the script itself when they are needed:

- **Exit 71 with customers on the bridge** (the live process would not come back): repair it
  (`pm2 logs maky-storefront --nostream --lines 50`; `pm2 start maky-storefront` when PM2 still lists
  it, otherwise the registration the message prints, `pm2 delete maky-storefront; env -i HOME="$HOME"
PATH="$PATH" pm2 start npm --name maky-storefront --cwd /opt/storefront -- start -- -p 3000`), check that
  `curl -fsS 127.0.0.1:3000/sk` answers, then `set canonical-only`, `pm2 delete maky-storefront-bridge`,
  `sudo rm -rf /opt/storefront-build` (`/opt` is root's, so a plain `rm -rf` leaves the emptied directory behind).
  Until then `/opt/storefront-build` is what the bridge serves from.
- **Exit 75 with "customers are still on the bridge"** (nginx would not take them back): the same last
  three commands, once nginx will reload.

What differs from a plain restart, and is accepted:

- **Version skew at the first flip.** A customer who loaded a page from the old build and asks for its
  chunks just after the flip meets the new build, as in any deploy. There is none at the flip back: the
  same artifact (same BUILD_ID, chunks and server-action keys) runs in both processes.
- **Per-process caches.** A `/api/revalidate` that reaches nginx between the live process's start and
  the flip back updates only the bridge, so the few pages the gate warmed on the live process can stay
  stale until the next revalidation. The window is the length of the gate, and publishing the document
  again closes it.
- **The bridge listens on every interface** for the minutes it runs, as the live process does on its port all
  the time: it is started the way that process is, `next start -p <port>`, with no `-H`. `-H 127.0.0.1` would keep
  it on loopback and does not work: Next hands the proxy a URL whose host it has turned from `127.0.0.1` into
  `localhost`, and calls a rewrite internal only when its origin equals the one built from `-H`, so `/sk` →
  `/sk-eur` became a request to the bridge itself and every market page answered a 301 to its own address (the
  first `--rehearse`, 2026-10-06; reproduced on a minimal app with the same Next 16.3.6, where no `-H` and
  `-H 0.0.0.0` answer 200). Do not put `-H` back. Whether a port is reachable from outside is the security
  group's doing and cannot be read from the box: 3100 has to stay closed there, as 3000 should be.
- **The bridge's image cache starts cold.** The live process takes over the images of the build it displaces
  (§13.2); the bridge has only what the gate warmed and what the customers on it asked for, each encoded on its
  first request, and that goes with the scratch tree.
- **A process that has just started takes the catalogue release in the background.** Until it has, it
  serves the older `MAKY_CATALOG_CONTENT_*` files. That is what the release check above is for: the
  bridge is not used until it serves what the live process serves, and the live process on the new
  build is waited for before customers go back. If it does not catch up within the wait, customers go
  back anyway (the build is verified and live) and CFM reads its status until it has adopted.
- **Both processes are registered from a clean environment, at every deploy.** `pm2 start` keeps, with the
  process, the environment of the shell that registered it, and `pm2 stop` / `pm2 start <name>`, which this
  deploy used to end with, start it again from that record unchanged. The live process had been registered
  (and, going by the runbooks of the time, restarted with `--update-env`) from an agent's interactive SSH
  session, so its record carried that session's environment, tokens included, through every deploy. Found by
  the first bridge deploy (2026-10-06, names only, values never read): 153 variable names in the process, 28
  of them from agent sessions (`CLAUDE_CODE_*`, `CLAUDE_*`, `ANTHROPIC_BASE_URL`, among them a messaging
  token). A value stored with a process also wins over `.env`, because Next does not overwrite a variable
  that is already set.
  - **What was read on the box** (2026-10-06 20:22 UTC, names only, values never printed). The one PM2 record
    of `maky-storefront` (`fork_mode`, node running `/usr/bin/npm start -- -p 3000` in `/opt/storefront`, logs
    in `~/.pm2/logs`, no other options) held 83 names, a copy of the environment of a whole interactive SSH
    session: the 28 above plus `HOME`, `PATH`, `TMUX`, `SSH_*`, `VSCODE_*`, `MCP_*` and the like. Of `.env` it
    held only `NEXT_PUBLIC_CF_WEB_ANALYTICS_TOKEN` and `NEXT_PUBLIC_GTM_ID`, with the values `.env` has. The
    PM2 daemon and `~/.pm2/dump.pm2` are clean (no session names; the dump holds `maky-storefront` and
    `maky-smtp-app`, and `pm2-ubuntu.service` is enabled), so a reboot of the box starts the app clean. The 30
    names of `.env` that are not in `/proc/PID/environ` are no fault: Next reads `.env` itself, inside the
    process.
  - **What the deploy does now.** In the swap it takes the old record away (`pm2 delete maky-storefront`,
    while the bridge holds customers) and registers the process again with
    `env -i HOME PATH LANG [PM2_HOME] pm2 start npm --name maky-storefront --cwd /opt/storefront -- start -- -p 3000`,
    keeping the log paths of the record it replaces so that the market read-back still reads the file the
    boot wrote to. That is the record that was read (fork_mode, node, `npm start -- -p 3000`, the directory,
    the logs) without what the SSH session added. The bridge is registered the same way. Everything the app is
    configured with is in `.env`, which Next reads itself. The deploy that first does this resets the restart
    counter and the uptime PM2 shows. If PM2 will not delete the record the deploy stops there and rolls
    back; if the restore cannot register it either, it falls back to the record PM2 holds (a live process
    whose environment is not clean is better than none).
  - **What it says about it.** After each start one line per process, read from `/proc/PID/environ`, names
    only: `environment of <app> (pid N): K names, none looks like a credential, none hides a value of .env`,
    or a warning that names (never values) those that look like credentials (`CLAUDE_*`, `ANTHROPIC_*`,
    `*TOKEN*`, `*SECRET*` and the like) and are not `.env`'s, and those `.env` defines too, whose stored
    value wins. Warn-only. The preflight warns the same way about names the shell the deploy runs in
    exports and `.env` defines too, because the shell's value wins in the build. Whether the environment of
    the PM2 daemon leaks into what `env -i pm2 start` registers was measured on the first deploy with this
    registration (2026-10-07, `5f2ad3c`): the new record held 9 names (`HOME`, `LANG` and `PATH` from `env -i`,
    and `NODE_APP_INSTANCE`, `PM2_HOME`, `PM2_USAGE`, `PWD`, `unique_id` and the app name, which PM2 adds itself)
    and the process 77 (25 `npm_*` and 52 more: PM2's own record fields, npm's `COLOR`, `EDITOR`, `INIT_CWD`,
    `NODE`, `NODE_PATH`, and the names above), none from a session and none flagged. The count follows the PM2
    and npm versions, so nothing pins it. The script reports and does not filter.
  - **What it does not do: `pm2 save`.** That writes `~/.pm2/dump.pm2`, which `pm2 resurrect` reads, and the
    dump is clean today, so nothing needs it. It must never run before the live process is registered
    afresh (it would write the old record into the dump) and never while the bridge exists.
  - **Rule: never `pm2 restart ... --update-env` for this app.** It adds the whole environment of the calling
    shell to the record and never removes a name. An `.env` change needs only `pm2 restart maky-storefront`:
    Next reads `.env` itself when the process starts. A variable that must reach the process goes into `.env`,
    never into the shell that restarts it.
  - **To find the live server process, use its working directory, not its name.** `maky-smtp-app` runs a
    `next-server` too (Next 15), so `ps ... | awk '/next-server/'` takes both. Next sets the process title
    `next-server (v16.x)`, which makes `/proc/PID/comm` start with `next-server`; the live one is the one
    whose `/proc/PID/cwd` is `/opt/storefront` (`server_pid_in` in the script does exactly this).
- **A relative `*_PATH` or `*_DIR` in `.env`** resolves against the bridge's working directory. The
  preflight names such variables, never their values.
- **The build competes for CPU** with the live process; `nice -n 10` gives the live process the first claim.

### 13.2.2 Changing the deploy scripts

`deploy-production.sh` and `nginx-upstream.sh` have a regression suite that runs them for real:
`pnpm test:deploy-box`, about ten minutes (117 cases). It is not part of `pnpm vitest run`, which the deploy
preflight runs on the live box before every deploy.

The suite builds a whole box in a temporary directory (`src/lib/__fixtures__/deploy-world`): a git
checkout with a live `.next`, a `pm2` that really starts and stops web servers which serve the tree
they were started in, an nginx that reads the same two files and routes by the group it last loaded
(a reload takes effect a moment after it returns), a `pnpm` that "builds", and an app that writes into
the tree it serves as `next start` does. Nothing is mocked inside the scripts. What is asserted is what
a customer would have met (two clients ask for the home page all the way through) and what the box looks
like afterwards, for the deploy that goes well and for a failure at every step that can fail: the build,
the relocation audit, the gate on the bridge, nginx refusing the switch, the swapped-in build failing its
gate, the restore failing (exit `71`), nginx refusing to take customers back (exit `75`), and the refusals
that come before anything is changed. A bridge that is not ready has its own cases, one for each way it can
answer (a 500, a redirect, a redirect to the very address asked, a transfer cut off after its 200, a port nobody
listens on), and the fixture's app answers a market page with the redirect to itself when it is started with
`-H 127.0.0.1`, as Next 16.3.6 did on the box, so a `-H` put back into the bridge's start line stops the deploy
there. The read-backs have their own cases: the category list (loaded, loaded
after a retry, never loaded, no endpoint, refused slugs), the catalogue release (the bridge behind and
catching up, behind for good, behind on fitment only, not following the manifest, behind after the swap)
and the GraphQL types: those of the commit generated before the preflight tests, on a dry run too (the
fixture's `vitest` fails on the types of an earlier commit, as the real suite does when a commit brings a new
document), a codegen that fails refusing the deploy before a test or a build ran, and the build's own handed over
after the commit point and not before. The fixture's `pm2` keeps, as the real
one does, the environment of the shell that registered a process and starts it again from that record. Its live
process was registered from a shell that exported an agent session's variables, so the cases for the clean
registration see them go (in the bridge, restart and classic flows), the log paths of the old record kept, a
daemon whose own environment leaks into what it starts, a `maky-smtp-app` with a `next-server` of its own, and PM2
refusing to delete the old record.

The hero warm-up of the gate has three: the first deploy of the suite, where one of the two images answers 503
and both gates still ask for both, an image optimizer that never answers (three seconds, the second image left
alone, no warning) and one that starts an image and never finishes it (cut off after six seconds, the warning, the
gate passed).

The optimised images have theirs. The fixture's old build holds one, both builds say which Next made them, and its
app indexes the image cache it finds at the first image request of a process, taking as long for each image as a
control file says, and logs when it is done, where and over how many. So the cases see the image go into the new
build in the bridge, restart and classic flows with its bytes untouched, the live process index it before customers
come back (and before the gate asks for the home photo, with an index slower than that warm-up would wait), the
bridge start with none, a process that answers no image cost the wait it was given and a warning, the images stay
with the snapshot across a different Next, with `CARRY_IMAGE_CACHE=0` and when there are more than
`IMAGE_CARRY_MAX`, a setting that would not do what it says
refused, and every rollback after a swap put the image back, with the home photo the new process had added to it.

The restored build has two more: the fixture's app reads `next.config.js` from the directory it is started in, as
`next start` does, and says in every answer which one it has, so the cases see the old build come back with its own
configuration and the checkout at its commit, and a change somebody made in the checkout meanwhile left alone.

The image widths have three: the fixture keeps what the optimizer allows in `next.config.js` and what the pages ask for,
with the redirects, in the build, so a release with fewer widths passes on the bridge and on the live process and a
rollback from it answers all the old ones; a build that refuses a width of its pages or of an open page, or takes any
width, reaches no customer; and a restored build left beside the new configuration keeps customers on the bridge.

The bridge without a catalogue walk and the hand-back have their own cases: the bridge is given no sitemap warm-up
over an `.env` that holds production's values and runs the queue `.env` gives (read back from its boot line), the
live process is given neither, a queue given for one run is read back (and a daemon that changes it is reported),
the bridge reads the index and one shard, the live process the same two with customers on the bridge and every shard
once they are back on it (the fixture's app logs when which port asked for which shard, and a slow shard shows
which process customers were on while it was read), the bridge is removed only after the commit point, a shard
broken only on the live tree puts customers on the bridge again and rolls the deploy back before the commit point,
the rollback still happens with the gap of a restart when nginx will not take the bridge again, nginx refusing the
hand-back leaves customers on the bridge for the sitemap read and ends in exit `75`, the order of PR 164 is one
setting away, a rehearsal reads one shard, the plan shows the order, and a setting that would not do what it says
is refused before anything starts.

What it cannot show is how the real nginx and PM2 behave; that is what `--rehearse` and the first deploy
on the box are for. A new failure path gets a case here. To see that a case really guards its behaviour,
break a copy of the script on purpose and point the suite at it:
`DEPLOY_SCRIPT_UNDER_TEST=/path/to/broken-copy.sh pnpm test:deploy-box`.

### 13.3 Snapshots and rollback — never `cp -al`

`/opt/storefront-rollbacks/` is `root:root`, so every move into or out of it needs
`sudo mv`. Deliberate: an agent working in `/opt/storefront` cannot delete the rollbacks
by accident.

- **Out (deploy):** `sudo mv -T .next /opt/storefront-rollbacks/.next.rollback-<prev-sha>-<prev-BUILD_ID>-<UTC>`
- **Back, automatic** (the deploy just failed): `sudo mv -T <snapshot> .next`. That
  snapshot is the artifact this run displaced seconds ago, nothing else refers to it, and
  `mv` is instant. The script does this itself, with the live process stopped first and
  started again after, and in bridge mode customers are moved back only once it answers.
  Before that start it also puts the checkout at the commit the restored build was made from
  (`checkout_live_commit`), because `next start` reads `next.config.js`, what that imports and
  `public/` from the checkout, not from `.next`. Until 2027-01-01 it did not: the build of
  `484b1591` came back under the configuration of `1d36ac37`, which allows seven image widths
  where that build asks for fifteen, and for six minutes most images of the live site were a 400
  or no answer (1 056 failed requests). The checkout is then on no branch; the message names the
  one to go back to for the next attempt. It never overwrites an uncommitted change: the old
  build then starts anyway and the message says what to check.
  For the same reason **do not restart `maky-storefront` while the checkout is ahead of the live
  build** (moved to the new commit, not deployed yet): the preflight warns when the
  configuration of the two differs. First `git checkout <git_sha of .next/MAKY_DEPLOY_META>`.
- **Back, manual** (restoring an older, pinned build): `sudo cp -a <snapshot> .next`, so
  the snapshot survives and can be used again.
- Always `-T` on `mv`. Without it, if the target directory already exists, `mv` puts
  `.next` **inside** it instead of failing — which corrupts the snapshot and breaks the
  automatic restore that depends on it. The snapshot name also carries a UTC timestamp so
  a repeat deploy of the same sha cannot collide in the first place.
- The snapshot is named after the **commit the snapshotted build came from**, read from
  its `MAKY_DEPLOY_META` — not from `git HEAD`, which is the commit about to be built. A
  build with no metadata is named `unknown`, which is honest; during an incident people
  read directory names, not the files inside them.
- **Never `cp -al`.** Hardlinks share the inode, and `next start` rewrites ISR cache
  under `.next/server/app/*.html` with `O_TRUNC` — it modifies the existing inode rather
  than replacing the file, so the live server silently mutates the snapshot. Static
  chunks under `.next/static/` are never rewritten after a build, so a hardlinked
  snapshot is not useless — but it stops being _immutable_, which is its whole point.

Manual rollback to a known-good build — seconds, no rebuild:

```bash
ls /opt/storefront-rollbacks/                  # what is available
cat /opt/storefront-rollbacks/<pick>/MAKY_DEPLOY_META   # which sha it was built from
pm2 stop maky-storefront
cd /opt/storefront
rm -rf .next                                   # only now: the snapshot is safe
sudo cp -a /opt/storefront-rollbacks/<pick> .next
sudo chown -R ubuntu:ubuntu .next              # PM2 runs as ubuntu and writes ISR cache
git checkout <git_sha from MAKY_DEPLOY_META>   # keep the tree in sync with the artifact
pm2 start maky-storefront
```

A manual rollback starts without the optimised images: since the deploy carries them forward (§13.2) they are in
the live `.next/cache/images`, which the `rm -rf .next` above removes, and a slimmed snapshot has none. They are
made again on demand. Whoever wants to keep them moves that one directory aside before the `rm -rf` and into the
restored `.next/cache/` before the start, and only when `diagnostics/framework.json` names the same Next in both.

**Do not rebuild from a branch during an incident** — slow, and the result is unverified
at the worst possible moment. Restore the artifact, then diagnose.

Keep at most 2 snapshots. A snapshot that must never be pruned gets a **sidecar** marker
next to it, not a file inside it:

```bash
sudo touch /opt/storefront-rollbacks/.next.rollback-b6b633da-JAODjLtaigo1DL9m6h614.keep
```

The marker must stay outside the directory because a restore moves the snapshot's
contents back into the live tree. A `.keep` stored inside would ride along, and the next
deploy would move it into the new snapshot — silently pinning the wrong build and letting
the one you meant to protect be pruned.

### 13.3.1 What may be on disk under `.next` — and what may not

**The files under `.next` are the build's own, and they stay the build's own while the server runs.**
On 2026-10-12 they did not: the live `.next` grew 5 to 8 GB a day (45 GB free of 116), a snapshot 15.5 hours old
held 136 508 files and 5.2 GB under `server/app` next to a 130 MB build, and every deploy moved that growth
into the next snapshot.

**Why it grew.** The build prerenders one market, `sk-eur`: `generateStaticParams` in
`src/app/[channel]/layout.tsx` lists the other channels only when it has `SALEOR_APP_TOKEN`, which the production
build does not. Every URL of the other eleven markets (and every product or category page the build did not
enumerate) is rendered when somebody asks for it, and Next's stock cache wrote what it rendered to
`.next/server/app/<path>.html`, `.meta`, `.rsc` and `.segments/**` (7 files, about 210 KB measured, 267 KB on
the box) and never removed it. The sitemap names some 238 000 URLs; 19 501 pages had been written in 15.5 hours.

**What keeps it from happening again.**

- **`cache-handler.mjs`**, set as `cacheHandler` in `next.config.js` for the production build and server (not for
  `NEXT_OUTPUT=standalone`, development or tests). `next start` reads it from the `next.config.js` of the checkout, not
  from the build: an older build put back from a snapshot runs with it too, and a checkout without the file brings the
  stock cache, and its disk growth, back (checked with the stock build in a project directory that has the handler). It is Next's own `FileSystemCache` with one change in `set`:
  an entry is written to disk only while the build runs, or when it is one the build made (a page of the build is
  refreshed on disk, so a restart still picks up the regenerated version). Anything else lives in the memory
  LRU and nowhere else. Since Next 16.5 (upgrade to 16.5.3, 2026-12-18) the server no longer rewrites a build page
  in `server/app`: Next hands the handler a key that carries the owning route
  (`/route-cache/APP_PAGE/<sha256 of the route>/$/<path>`), copies a page of the build to
  `.next/server/route-cache/…` on its first read and replaces that copy when the page is regenerated. `server/app`
  is the build's and nothing rewrites it; `server/route-cache` holds copies of pages the build made, one of each at
  most (the handler takes a page for the build's when the copy is there, or when the build's `.meta` names the key
  as its own, `routeCache.key`). Measured on a local build of this repository: 1 030 files in `server/app` before
  and after 17 pages of seven markets were visited, and 41 files in `server/route-cache`, the copies of the five
  build pages among them. `get` is untouched for every request except one that can be a Server Action (below), so
  tags, `revalidatePath` / `revalidateTag` and stale-while-revalidate work exactly as before. Any doubt (an unknown
  kind, a path that cannot be built) means memory only: this class can write less than the stock one, never more.
  The second change is in `get` and is about Server Actions, not about the disk: **a Server Action on a page whose
  stored copy is stale answered 500** (found 2026-11-04). With Cache Components Next looks the page up for an action,
  and for a stale copy it schedules a background re-render of the page with the action's own request (same `req`,
  `res`, header and body). That render enters the action handler a second time on a body the first pass is
  reading: one parser fails with "Unexpected end of form" and sets the shared response to 500, the other runs the
  action (the cart line is added) and renders the page. It repeats on every click until a plain visit refreshes
  the copy, so it showed after a restart (build copies are old) and while Saleor was slow (a failed read gives
  the page a 5 second life). The handler is made per request and is given its headers; to a request with a
  `next-action` header or a form content type it returns the page copy dated a minute ahead, which Next counts as
  fresh, so the second render is never scheduled. It returns a copy and writes nothing; the resumable state is
  the same. A Next upgrade may fix it upstream (the same app on 16.4.5 answers 200; the lookup is still in the
  code of 16.3.8, which was read and not run), after which this can go; until then
  `src/config/cache-handler.test.ts` pins it, through Next's own `IncrementalCache`. On 16.5.3 the lookup and the
  scheduled re-render are still in the code, and whether an action on a stale copy still fails without the answer
  was not established (2026-12-18: an action sent as text answered 200 with the answer switched off, but it did so
  on 16.3.6 as well, so that request does not reproduce the fault; it takes a form post). The answer stays, and it
  is dated on the clock Next compares with since 16.5, the monotonic one. Never answer it by a
  proxy rule that skips the action or by a rewrite table (PR 91, reverted): the stale copy is looked up in any
  case. `cacheMaxMemorySize` is 256 MB (Next's default is 50), for the page
  store and for the `"use cache"` store each: about a thousand market pages next to the whole prerendered set, 412 MB
  more than today once both stores are full (up to some 550 MB: the page store counts characters, and V8 keeps a
  string with a letter outside Latin-1, such as the č or ł of the Czech and Polish pages, at two bytes a character).
  The reason for that size is below.
- **`images.maximumDiskCacheSize`** is 512 MiB (3 GiB until 2026-12-25: the 273 885 files of a cache that size took 181 s to index at a process's first image, and the cap would have settled the wait near 220 s; 92.5 % of the image and width pairs asked for in 8 days were asked for once, so the larger cache mostly held images nobody asked for again; the first start after the change still reads the old cache once and evicts down to the cap, which the first deploy with it did not survive, §13.2: a cache of that size is no longer carried over). The optimised-image cache (`.next/cache/images`) is the other thing a
  server writes; Next's default bound is half of the free disk at the first image request. Checked end to end with
  the cap lowered to 200 KB: 60 image variants that fill 619 KB without a cap left 186 KB in 20 files, and the
  oldest one had to be encoded again.
- **The deploy.** The build that goes live is installed without `cache/turbopack`, the compile cache `next start`
  never reads (141 MB). After the commit point, `scripts/ops/slim-next-dir.mjs` takes the snapshot it just made down
  to the build: the page-cache files whose route is neither a route nor a dynamic route of the snapshot's own
  `prerender-manifest.json` (the pages the build never made; under `server/app` and, for a server on Next 16.5 or
  later, under `server/route-cache`), `cache/images`, `cache/turbopack`. It keeps the build's
  own pages, `cache/fetch-cache` and the snapshot's modification time (that orders the pruning), and it refuses a
  directory without a `BUILD_ID`, one named `.next`, and one whose manifest and files do not belong together. A
  failure is a post-deploy step (exit `75` names "snapshot slimming"); a rollback never reaches it, so a snapshot
  that is put back is what was moved out. One directory leaves the snapshot before that: `cache/images` goes into
  the new build in the swap and comes back on a rollback (§13.2), so after a deploy the optimised images are in the
  live `.next` and the slimming finds none to remove, unless they stayed behind (another Next, `CARRY_IMAGE_CACHE=0`).
  The log block carries `snapshot: <name> (N MB)`, `images:` and
  `disk: N MB free`, and the preflight warns below 20 GB free (`WARN_FREE_DISK_MB`) as it refuses below 10 GB.
  `cache/fetch-cache` is kept on purpose and is small only in a `.next` that this handler served: the build's own is 7
  files and 69 KB, but the stock server that ran before had written 4 593 entries, 1.8 GB, into it in 9.6 hours (93 %
  `sitemap`-tagged Saleor responses of 0.5 to 1 MB), so the first snapshot after the switch (2026-10-15) was 1 782 MB
  next to a live `.next` of 59 to 61 MB. Later snapshots should be about 60 MB, because `fetch` entries now stay in
  memory.

**What this changes, and what it does not.** Prices and availability come from Saleor as before: the price runs in a
sandbox gave the same answers as the stock cache after a change, after a webhook and after the 60 s an entry stays
fresh. Page speed is the same for every page that is still in memory, which is every page of the hot set. Five things
differ and are accepted:

- A page the build did not make is kept in memory only. One pushed out of the LRU while it is still valid (a page is
  valid for an hour, `cacheLife("minutes")`) is rendered again on its next visit, as a first visit is, where the stock
  cache would have answered from its disk copy and refreshed it in the background. Measured on 20 pages asked for one
  second apart, with a Saleor that took 150 ms per call: 641 ms for a first visit, 182 ms for a page in memory, and
  for a page more than a minute old that 1 600 other pages had pushed out 602 ms, against 184 ms with the stock cache
  (with a Saleor that answers at once: 199, 44 and 148 ms, against 60 ms). 256 MB kept those pages through 800 other
  pages and lost them by 1 600. The LRU is sized so that this is the exception: it holds about a thousand pages. The
  box's crawlers touched more distinct pages than the first estimate of 900 to 1 250 an hour (nginx, 39 hours to
  2026-10-15: median 1 623, peak 3 686), and the same LRU holds the `fetch` entries too, so a page stays in memory for
  roughly 20 to 25 minutes (an estimate), less while a crawler walks the sitemap: the stock server wrote `fetch`
  entries, 93 % of their bytes `sitemap` responses of 0.5 to 1 MB, in bursts of 270 to 645 MB an hour, 1 to 2.5 times
  the whole LRU. On the box a page that is not in memory costs its first render, 0.19 to 0.31 s, and one that is costs
  2.3 to 2.6 ms; 4.9 % of the repeat visits came 25 to 60 minutes after the last one (1.0 % of all page views), which
  is the share this can touch. If the nginx log shows many visits to the same long-tail URL 20 to 60 minutes apart,
  the first thing to try is to keep the large `sitemap` responses out of the shared LRU (the product walk, the bulk of them, has been out of it since 2026-10-30: `docs/design/seo-indexing-bing.md` §8), then a larger LRU (watch the
  RSS of `next-server`, below, and the 10 GB `deploy-production.sh` wants free), then a bounded disk tier; not the
  stock behaviour back.
- After a `pm2 restart` the pages of the markets the build did not make start cold and are rendered on their first
  visit. The stock cache kept what it had written, old prices included: a price changed in Saleor while the server was
  down was shown from the disk copy after the restart; now it is rendered with the current one.
- During a Saleor outage a page that is not in memory cannot be served stale from disk.
- A snapshot is now the build and its fetch cache, not a copy of the server's whole working set. A rollback starts
  without the pages the old server had written (rendered again on their first visit); before, it started warm from a
  snapshot of 5 to 16 GB. The optimised images come back with an automatic rollback (§13.2) and not with a manual
  one from an older snapshot (each image is then encoded again on its first request, AVIF slowest). Images and pages
  come back by themselves within the first hours.
- The process is bigger and has surges. Read on 2026-10-18, 57 hours after the handler went live (GB here are kB /
  1 000 000): between surges `next-server` sits near 3.5 GB (3.46 GB at the last reading), where the 62-hour stock-cache
  process before it had a median of 2.5 GB and a maximum of 2.9 GB. At 9.6 hours old the two were level (stock 2.13,
  now 2.10 GB), at 24 hours they were 2.83 and 3.46 GB, at 57 hours 2.56 and 3.46 GB. That is the order two stores of
  256 MB should add on real pages (the 412 MB above was measured on test pages some 20 % smaller than the box's), not a
  proof of it. Twice a crawler surge (2 400 to 7 400 requests per 10 minutes against the usual 500 to 700; the second
  lasted one 10-minute bucket) took the process from 2.8 and 3.7 GB to 4.6 to 5.0 GB within one or two minutes (peak
  5.02 GB, 2026-10-17 19:43); it stayed there for 91 minutes and for 6 hours and then fell by 2.1 and 1.6 GB within
  one minute. Stock-cache processes had such excursions too (4.60 GB on 10 October, 3.85 GB on 12 October); what is new
  is the higher floor. No restart, no `heap out of memory`, no kernel OOM, `available` 10.7 GB at 3.46 GB. Why the
  process rises and why it stays up is not measured: the V8 heap cannot be read from outside, its limit is 4 288 MB
  (Node 24.15), so at 5.0 GB part of the process is not heap.

**Rules.**

- Never `experimental.isrFlushToDisk: false` to "stop it writing": the image optimizer only keeps its disk cache while
  that switch is on, so the cap above would arrive by switching it off. Never `cacheMaxMemorySize: 0`, which turns
  the memory cache off and with it every page the handler no longer writes. And never `images.customCacheHandler`:
  it would send the optimised images through the handler, which keeps what it does not know in memory only.
- A Next upgrade means reading `node_modules/next/dist/server/lib/incremental-cache/file-system-cache.js` again: the
  handler extends that class. If it moves, the build and `next start` fail on the import (loud), and
  `src/config/cache-handler.test.ts` fails first. Four more things were version-bound at the upgrade to 16.5.3 and
  are worth the same look: what a throw out of `"use cache"` does (`src/lib/cache-fault.test.ts` pins the version and
  says how to repeat the comparison; up to 16.3.6 it was a 500, on 16.5.3 the page is kept without that part for the
  reader's whole lifetime), the format of a shell's stored resume state (`pnpm check:shells` after a build),
  `scripts/ops/slim-next-dir.mjs` against the directories the server writes to, and the `"use cache"` store
  (`use-cache-handler.mjs`; since 16.5 Next's own stores bytes as ours does).
- Do not delete files under the live `.next` to free space. Measure:
  `du -sb .next/server/app .next/server/route-cache .next/cache/*` and
  `find .next/server/app .next/server/route-cache -type f | wc -l`, and
  `du -sm /opt/storefront-rollbacks/.next.rollback-*` for the snapshots. With this handler `server/app` stays the
  size the last build left it, whatever was visited since (887 files and 11 MB in the sandbox after 3 000 foreign
  pages; the stock cache had 21 000 files and 627 MB more by then), and `server/route-cache` (Next 16.5 and later)
  stops at one copy of each page the build made; a count that keeps growing with the traffic is the old behaviour
  or a different handler.
- An old snapshot made before this change holds the pages its server wrote. Slim it by hand, dry run first, and only
  with the owner's go-ahead (it deletes files on the box):
  `node scripts/ops/slim-next-dir.mjs /opt/storefront-rollbacks/.next.rollback-<sha>-<BUILD_ID>-<UTC>`, then the same
  with `--apply`. Never a pinned snapshot's sidecar, never the live `.next` (the tool refuses a directory named
  `.next`). The contents of a snapshot belong to `ubuntu`, so no `sudo` is needed; a snapshot restored with
  `sudo cp -a` and not `chown`ed is the exception.
- What the live `.next` looked like, measured 2026-10-15 at the deploy and again 57 hours later: `server/app` 897 files
  and 12.4 MB, `cache/fetch-cache` 7 files and 69 KB, unchanged; free disk fell 469 MB in 2.4 days (53 283 to
  52 814 MB) where it had fallen 5 to 8 GB a day. `cache/images` is what still grows, about 380 MB a day (905 MB in
  24 529 files after 2.4 days); at that rate it reached its then cap of 3 GB in about a week and then
  evicted the least recently used (the cap is 512 MiB, `512 * 1024 ** 2` bytes, since 2026-12-25). If it passes 10 % over the cap, `images.maximumDiskCacheSize` is not in force. Until the
  deploy carried it forward (§13.2) every deploy emptied it, so it rarely got there; now it stays at the cap, and a
  process that starts with it full reads all of it before its first image (15.8 to 26.7 s for 3 GB on a cloud
  machine, not measured on the box): the `images:` line of `/opt/DEPLOYMENTS.log` says what it was on each deploy.
- Memory is read from history, not from one reading, because `next-server` moves by gigabytes in a minute. `/var/log/atop`
  holds a sample a minute of every process (readable without `sudo`, kept since 2026-09-19):
  `atop -r /var/log/atop/atop_YYYYMMDD -P PRM | awk '$7 == PID && $8 == "(next-server" {print $4, $5, $13}'` prints date,
  time and RSS in kB (the name has two words, so the fields are shifted by one; `PID` is the `next-server` whose
  `/proc/PID/cwd` is `/opt/storefront`, `maky-smtp-app` runs one too). Act on: a restart count above 0 for
  `maky-storefront`, `heap out of memory` in its error log, an OOM line in the kernel log, any minute above 6 GB, or a
  lowest minute of the day above 4 GB two days running (thresholds set on 2026-10-18 from three days of history). Do
  not act on a single reading between 3 and 5 GB, or on an excursion that goes back by itself. First aid for a heap
  OOM is a larger `--max-old-space-size` in the environment the process is registered with (`deploy-production.sh`
  starts it from a clean one, §13.2.1; `.env` is read too late for V8); then measure what filled it.
  The process measures itself too: once a minute a production server prints one `[memory]` line to the PM2 out log
  (`src/lib/memory-log.ts`): `rss`, `heapUsed`, `heapTotal`, `heapLimit`, `external` and `arrayBuffers` in MB, with its own
  time (`grep '^\[memory\]' ~/.pm2/logs/maky-storefront-out.log | tail`). A plateau of held garbage shows as `heapUsed`
  falling with `rss` in one minute, live data as `heapUsed` staying high after `rss` has fallen, native memory as `rss`
  well above `heapTotal` plus `external`. `MAKY_MEMORY_LOG_SECONDS` sets the interval (default 60, held between 10 and
  3 600) and `0` turns it off; a restart is enough.

### 13.4 When the build fails

A build that fails in the scratch tree changes nothing a customer can see: the live process was
never touched, the scratch tree is removed, and the log is at `/tmp/maky-deploy-<UTC>.log`. What
follows is for `--classic` and for anything done by hand.

- **Never start PM2 over a partial `.next`.** A build killed halfway leaves an
  unservable tree; starting it turns a failed deploy into an outage.
- `rm -rf .next` is **forbidden before the snapshot exists** — that is what leaves you
  with no fast rollback. After a _failed_ build it is exactly right: delete the partial
  artifact, restore the snapshot, then work out why the build failed.
- `pm2 restart maky-storefront` is a valid recovery **only after a build that finished**
  (`.next/BUILD_ID` exists and the smoke test passes). It is the fix for the unstyled-site
  symptom in §13.1. After an interrupted build it starts the broken tree — roll back
  instead.

### 13.5 Smoke test — HTTP 200 is not the test

The failure mode this catches returns 200. The page must be _styled_, and the stylesheet
must be one this build actually contains. Run this against `127.0.0.1:3000` — that is the
rollback gate. The same checks against nginx and the public URL come after the commit
point and only warn (§13.2). In bridge mode the gate runs twice: on the bridge
(`127.0.0.1:3100`) before any customer is sent there, and on the live process after the swap.

```bash
HTML=$(mktemp)
curl -fsS http://127.0.0.1:3000/sk -o "$HTML"
CSS=$(grep -oE '/_next/static/[^"]+\.css' "$HTML" | head -1)
test -n "$CSS" || { echo "FAIL: no CSS chunk in the served HTML"; exit 1; }
test -f ".next/${CSS#/_next/}" || { echo "FAIL: served CSS is not in this build"; exit 1; }
curl -sS -o /dev/null -w '%{http_code} %{size_download}\n' "http://127.0.0.1:3000$CSS"
curl -sS -o /dev/null -w '%{http_code} %{size_download}\n' "https://maky.store$CSS"
rm -f "$HTML"
```

Both must be `200` with a non-trivial byte count — a 200 serving an empty file is still a
broken site. Check the chunk **locally and through nginx**: they fail independently.

Two traps that have already produced wrong runbooks:

- **The path is `/_next/static/chunks/*.css`, not `/_next/static/css/*.css`.** Next 16
  with Turbopack emits stylesheets next to the JS chunks. A pattern anchored on
  `/_next/static/css/` matches nothing on a perfectly healthy page — verified against
  live production on 2026-08-01 — so it would fail every smoke test and trigger a
  needless rollback.
- **Guard against an empty variable.** `curl "$URL$CSS"` with an empty `$CSS` fetches the
  homepage and returns 200, so the test passes while proving nothing.
- **Probe sudo with `sudo -n true`, never `sudo -v`.** `-v` validates credentials, and
  that asks for a password even under `NOPASSWD` — the rule exempts running commands, not
  authenticating. `ubuntu` on this box has `NOPASSWD` from cloud-init, so `sudo -n true`
  succeeds while `sudo -n -v` answers "a password is required". A `-v` probe therefore
  blocks the deploy on a box where sudo was never a problem, which is how the first run of
  this script died (2026-08-01).

Finish with a look in a real browser. Automated checks cannot see a colourless button
(§4.2).

### 13.6 Never set `NEXT_OUTPUT` for a production deploy

`next.config.js` selects the output mode from `NEXT_OUTPUT`; unset means normal mode,
which is what production runs. PM2 starts `/usr/bin/npm start -- -p 3000` = `next start`,
which reads `.next` directly.

Setting `NEXT_OUTPUT=standalone` produces `.next/standalone/server.js`, which that PM2
command never launches — you get a build that looks fine and serves nothing new. The
variable is legitimate for the **Dockerfile**; the ban is on the production PM2 deploy
path only. Any runbook telling you to build standalone and copy `public` and
`.next/static` into `.next/standalone/` is stale — it does not describe this box.

### 13.7 Local validation

For a build artifact that only needs to be inspected, build in a **separate
worktree or clone** and never in the live deploy directory. Nothing about §13.1 changes
because the intent is "just checking".

### 13.8 Building aside and moving the build — why it is safe

A finished build names its own location in exactly two files, `.next/required-server-files.json`
and `.next/required-server-files.js` (`appDir`, the tracing root, the Turbopack root). Everything
else in `.next` is relative, so moving the build is a `mv -T` plus rewriting those two files. The
script does both and then proves the result instead of assuming it:

- `audit_relocatable` searches the finished build (source maps and `cache/` left out) for the scratch
  path and refuses the deploy if it is in any file other than those two;
- `rewrite_build_paths` rewrites the two files after the move (the JSON is parsed again, the write is atomic);
- the whole gate runs on the moved build, on the live process, before the commit point. If a moved
  build does not work, that is where it shows, and the snapshot goes back.

How it was established: a synthetic Next 16 app with `cacheComponents` and Turbopack, as in production,
was built in directory A, moved into B at the same sha and served from B; the real production artifact has
the same structure (read off the box, 2026-10-06). No run away from the box can show how its nginx and PM2
behave, so on a box that has never done a bridge deploy the first step is `--rehearse` (§13.2), and the
first bridge deploy is watched.

The same facts decide what the scratch tree must be: the commit as git has it (`git archive HEAD`, so
`MAKY_DEPLOY_META` describes what was built), a **copy** of `node_modules` (the script never installs;
preflight already refuses a tree whose lockfile differs from what `node_modules` was installed from)
and `.env`, on the same filesystem as `/opt/storefront` so that installing the build is a rename.

### 13.9 Secrets another system issues come from AWS SSM — never by hand

A key that another system issues for the storefront (today: the CMS's `preview-reader` key,
`PAYLOAD_PREVIEW_API_KEY`) reaches this server through AWS SSM Parameter Store — never through a
chat, a repository, a log or a person copying it (owner, 2026-09-26).

- The issuer writes a SecureString under `/maky/storefront/<issuer>/…`; `scripts/ops/sync-secrets.sh`
  copies the mapped ones into `/opt/storefront/.env` — atomically, mode 600, the previous file backed
  up outside the repo, values never printed. Exit `10` means `.env` changed: restart PM2 (a
  server-side variable needs no rebuild). `deploy-production.sh` runs it on every deploy, before
  the stop (a dry run only reports), so a rotated key is picked up by the next deploy on its own;
  between deploys, run the script and restart PM2.
- Access (IAM inline policies, set in CloudShell): `maky-ec2-ssm-role` (this server) reads
  `/maky/storefront/*`; `maky-cms-role` writes `/maky/storefront/cms/*` only.
- Only the parameters listed in the script's `MAPPINGS` are copied, each onto one variable, so an
  issuer can never override any other setting. A new secret = a reviewed `MAPPINGS` line, the issuer
  writes the parameter, the script runs, PM2 restarts.
- No other system gets write access to this repository for a hand-over (no deploy keys): code comes
  as a branch in its own repo, which this server can read, and is reviewed, merged and pushed here.
