# Withdrawal case V1 — kontrakt pre storefront

Stav prijatého odstúpenia a odpoveď zákazníka na ponuku zvozu. Nadväzuje na
`withdrawal-notice-v3`, ale nič z neho nemení: oznámenie, potvrdenie aj obnova pokusu
fungujú rovnako, aj keď je tento doplnok vypnutý alebo neodpovedá. Podpis, hlavičky a
limit 64 KiB sú rovnaké ako vo `forms-backend-v1`, `submissionId` v hlavičke sa rovná
`requestId` v tele.

Implementácia: `src/withdrawal/customer.ts` (endpointy a zákaznícky výstup),
`src/withdrawal/access.ts` (odkaz pre hosťa), `src/withdrawal/pickup.ts` (zvoz).
`manifest.json` má SHA-256 každého súboru.

## Endpointy

| Volanie | Výsledok |
| --- | --- |
| `POST /api/forms/withdrawal/case` | stav prípadov, ktoré dôkaz otvára, po jednej voliteľnej odpovedi zákazníka |
| `POST /api/forms/withdrawal/case-link` | pošle nový odkaz na adresu z oznámenia, ak číslo a adresa patria k sebe |

Žiadny GET. Otvorenie odkazu robotom alebo náhľadom pošty nič nezmení.

## Dôkaz (`proof`)

| `kind` | Čo dokazuje | Kto ho overil |
| --- | --- | --- |
| `attempt` | tento prehliadač práve odoslal oznámenie (`submissionId` + SHA-256 tela) | CMS |
| `account` | prihlásený účet vlastní objednávku | storefront v Saleore, pri každej požiadavke |
| `link` | odkaz z e-mailu (32 náhodných bajtov, 30 dní, odvolateľný, jeden prípad) | CMS |

Číslo podania, číslo objednávky ani e-mail nič nedokazujú, ani spolu. Neplatný dôkaz a
neexistujúci prípad majú rovnakú odpoveď 404. Účet bez odstúpenia dostane 200 a prázdny
zoznam. Odkaz storefront nikdy nedáva do URL, logu ani do úložiska prehliadača.

## Odpoveď zákazníka (`action`)

- `requestPickup` je otázka na cenu. Nič neobjednáva. Druhá otázka k tomu istému prípadu
  nič nevytvorí a vráti aktuálny stav.
- `decideQuote` odpovedá presne na ponuku, ktorej `digest` zákazník videl. Iná, nahradená,
  vypršaná alebo už opačne zodpovedaná ponuka vráti 409 a nič nezmení.
- Tá istá odpoveď pod tým istým `requestId` sa uloží iba raz.

## Chyby

| HTTP | Kód | Čo má urobiť e-shop |
| --- | --- | --- |
| 404 | `WITHDRAWAL_CASE_NOT_FOUND` | neukázať nič, ponúknuť nový odkaz a ručné oznámenie |
| 409 | `WITHDRAWAL_QUOTE_NOT_AVAILABLE`, `WITHDRAWAL_CASE_CLOSED` | načítať stav znova a povedať, že odpoveď sa neuložila |
| 409 | `UNSUPPORTED_WITHDRAWAL_CASE_CONTRACT` | považovať doplnok za nedostupný |
| 503 | `WITHDRAWAL_CASE_OFF` | doplnok skryť, ponúknuť e-mail |
| 400 | `INVALID_REQUEST` | opraviť údaje |
| timeout, iné 5xx, nečitateľné telo | – | pri odpovedi **nevie sa**, zopakovať tú istú pod tým istým `requestId` |

Staršie CMS bez tohto kontraktu vráti 404 bez tohto kódu; e-shop to berie ako nedostupné.

## Čo výstup znamená

- `status` je stav vybavenia, `next` jediný ďalší krok zákazníka. Vety píše storefront.
- `pickup.state`: otázka, ponuka, súhlas a objednaný zvoz sú štyri rôzne stavy. `booked` má
  vždy dopravcu, jeho číslo a deň.
- `goods.lines[].received` je súčet prijatých kusov. `quantity: 0` znamená, že zákazník počet
  neuviedol.
- `payments` sú iba dokončené platby s dokladom a iba tohto prípadu. Prázdny zoznam nie je
  nula: storefront napíše, že sumu preveríme.
- Interné poznámky, zodpovedná osoba, výpočet, iné prípady a rezervácie vo výstupe nie sú.

## Zapnutie

Global „Odstúpenia: stav, zvoz a výpočet“ v CMS (`caseStatus`, `pickup`) a `WITHDRAWAL_CASES=true`
v storefronte. Oboje je predvolene vypnuté. `GET /api/health/ready` má stav v
`forms.withdrawalExtras`.
