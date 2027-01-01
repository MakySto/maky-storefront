# Withdrawal notice V3 — kontrakt pre storefront

Oznámenie o odstúpení od zmluvy (SK/sk) bez povinného spôsobu vrátenia. Doprava,
vyzdvihnutie a vrátenie platby sa riešia až po prijatí a nie sú súčasťou tohto
kontraktu. Podpis, hlavičky a limit 64 KiB sú rovnaké ako vo `forms-backend-v1`;
kontrakt V2 sa nemení a oba bežia na rovnakej adrese.

Implementácia: `src/forms/withdrawalNotice.ts` (vstup),
`src/forms/withdrawalNoticeContent.ts` (publikované texty),
`src/forms/withdrawalNoticeReceipt.ts` (potvrdenie, A4, lístok, e-maily),
`src/endpoints/forms.ts` (endpointy). `manifest.json` má SHA-256 každého súboru.

## Endpointy

| Volanie | Výsledok |
| --- | --- |
| `POST /api/forms/withdrawal` s `experienceVersion: "returns-v3"` | uloží oznámenie a vráti potvrdenie |
| `POST /api/forms/withdrawal/status` | povie, či je presne tento pokus uložený; nikdy nič nevytvorí ani neodošle |

## Opakovanie

- Identita pokusu je `submissionId` a SHA-256 presných bajtov tela. Opakovanie posiela
  **tie isté bajty**, aj pôvodný `noticeSentAt`; čerstvý je iba čas a podpis požiadavky.
- Rovnaké bajty vrátia pôvodný záznam, pôvodné dokumenty a `duplicate: true`. Iné bajty
  pod tým istým `submissionId` vrátia 409 a o uloženom podaní nepovedia nič.
- Opakovanie dokončí iba to, čo prerušený prvý pokus nestihol. E-mail, ktorý sa už
  začal odosielať, sa automaticky neopakuje.

## Odpovede

| HTTP | Kód | Je uložené? | Čo má urobiť e-shop |
| --- | --- | --- | --- |
| 201 | – | áno, teraz | ukázať potvrdenie |
| 200 | – | áno, už skôr | ukázať pôvodné potvrdenie |
| 503 | `WITHDRAWAL_CONFIRMATION_PENDING` | áno | povedať to a zopakovať rovnaké bajty |
| 503 | `FORMS_BACKEND_NOT_READY` | týmto volaním nie | nič neuložené, iba ak to bol prvý pokus |
| 409 | `SUBMISSION_ID_CONFLICT` | iný obsah | nič neprepisovať, overiť pôvodné podanie |
| 409 | `WITHDRAWAL_EXPERIENCE_UNAVAILABLE` | nie | iný trh alebo jazyk než SK/sk |
| 404 | `WITHDRAWAL_NOT_FOUND` (iba status) | nie | možno poslať pôvodné bajty |
| 400, 413 | `INVALID_REQUEST`, `BODY_TOO_LARGE` | nie | opraviť údaje v novom pokuse |
| timeout, 3xx, iné 5xx, nečitateľné telo | – | **nevie sa** | zavolať status alebo zopakovať rovnaké bajty |

`WITHDRAWAL_EXPERIENCE_REQUIRED` alebo `INVALID_REQUEST` zo staršieho CMS znamená, že
V3 nepozná a nič neuložilo. Klient vtedy nesmie poslať V2.

`customerEmailStatus` je výsledok odovzdania zákazníckeho e-mailu poštovému serveru:
`sent` neznamená doručené, `unknown` znamená, že výsledok nie je známy. Odpoveď čaká na
poštový server najviac 4 sekundy, potom má stav `unknown` a odoslanie dobehne na pozadí.

## Identita objednávky

`saleorOrderId` a `orderLineId` sú vyplnené **iba** pri objednávke, ktorú e-shop overil
prihlásenému zákazníkovi, vtedy všetky. Pri ručnom zadaní sú všetky `null`. Prehľad
`customerOrderItems` je úplný alebo prázdny, nikdy skrátený. Odpoveď neprezrádza, či
objednávka existuje.

## Pripravenosť

`GET /api/health/ready` → `forms.withdrawalNotice.status`:

- `off` – `WITHDRAWAL_BACKEND_LIVE` nie je `true`,
- `not-ready` + `code` – chýba publikovaný text (`withdrawal-notice-copy`,
  `withdrawal-internal-email` alebo `market-settings` pre SK) alebo nesedí adresa adminu,
- `ready` – nové oznámenie sa prijme.

Pri `off` a `not-ready` sa nové oznámenie odmietne **pred** zápisom. Už uložené sa
dokončí s textami, s ktorými bolo prijaté, aj keď medzitým niekto text zmenil.
`forms.withdrawalAttention` sú počty prijatých oznámení bez potvrdenia alebo s
nedoriešeným e-mailom staršie ako 5 minút.

## Dokumenty

`printConfirmationHTML` a `parcelSlipHTML` sú úplné HTML dokumenty bez skriptov a
formulárov. Obsahujú text zákazníka, preto ich e-shop zobrazuje iba v `iframe` so
`sandbox` a `referrerpolicy="no-referrer"`.
