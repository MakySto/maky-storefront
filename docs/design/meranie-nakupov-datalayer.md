# Meranie nákupov: čo web dáva do `dataLayer` (7. 12. 2026)

Storefront iba plní `window.dataLayer`. Značky (GA4 `G-95LGZXT9W9`, konverzia Google Ads) sú v kontajneri
`GTM-5HNB9CTJ` a nastavuje ich vlákno „Nastaviť prvú reklamu v Google Ads“ (projekt MAKY Backend).

## `purchase` (úroveň 1)

Kedy: na stránke potvrdenia `/checkout/complete`, raz pre objednávku, ktorú tá istá karta prehliadača práve
vytvorila. Každá objednávka (karta, návrat zo Stripe, dobierka, nulová suma, B2B) prechádza cez
`navigateToOrderConfirmation()`, ktorá si objednávku označí v `sessionStorage`; potvrdenie označenie
zoberie a pošle udalosť. Obnovenie stránky, odkaz z e-mailu, iné zariadenie alebo neskoršia návšteva
nepošlú nič. GA4 aj Ads navyše odstraňujú duplicity podľa `transaction_id`.

```js
{ ecommerce: null }
{
  event: "purchase",
  feed_country: "SK",          // krajina trhu (štítok zdroja v Merchant Center)
  feed_language: "sk",         // jazyk trhu
  ecommerce: {
    transaction_id: "10012",   // Order.number, text
    value: 177.57,             // súčet price × quantity, bez DPH a bez dopravy
    tax: 41.97,                // DPH objednávky (B2B s prenesením daňovej povinnosti 0)
    shipping: 5.68,            // doprava bez DPH, pri dobierke vrátane poplatku
    currency: "EUR",           // mena objednávky
    coupon: "ZIMA10",          // len ak bol použitý kód
    payment_type: "online",    // alebo "cash_on_delivery"
    items: [{
      item_id: "UHJvZHVjdFZhcmlhbnQ6MjE1", // id variantu Saleoru = <g:id> vo feede Merchant Center
      item_name: "…",          // základný (slovenský) názov produktu, rovnaký vo všetkých trhoch
      item_brand: "SnowDrive", // atribút výrobcu z CFM, ak je
      item_category: "…",      // základný názov kategórie
      item_variant: "…",       // len ak sa líši od názvu produktu
      price: 121.95,           // jednotková cena bez DPH po zľave
      quantity: 1,
      index: 0
    }]
  },
  user_data: {                 // len so súhlasom ad_user_data, inak kľúč chýba
    sha256_email_address: "…", // SHA-256 normalizovaného e-mailu
    sha256_phone_number: "…"   // SHA-256 telefónu v tvare E.164
  }
}
```

Hodnoty sú z objednávky v Saleore (`order.graphql`), nie z košíka. Čitateľné meno, adresa, e-mail ani telefón
do `dataLayer` nejdú.

Kód: `src/lib/analytics/` (`purchase-event.ts`, `purchase-marker.ts`, `purchase-user-data.ts`,
`push-purchase.ts`), komponent `src/checkout/components/purchase-data-layer.tsx`. Testy:
`src/lib/analytics/purchase.test.ts`.

## `consent_update`

Cookie lišta po voľbe volá `gtag('consent', 'update', …)` (overené na živom webe 7. 12.: stav v GTM sa zmení
z denied na granted) a hneď potom pošle `{ event: "consent_update", consent: {…} }`, aby značka čakajúca na
súhlas mohla vystreliť ešte na tej istej stránke.

## Úroveň 2: celý lievik

Každá udalosť ide ako `purchase`: najprv `{ ecommerce: null }`, potom `{ event, ecommerce }`. Položka má ten istý
tvar ako v `purchase`, takže jeden produkt je v GA4 jeden riadok od výpisu po objednávku:

- `item_id` = id variantu Saleoru = `<g:id>` feedu (`UHJvZHVjdFZhcmlhbnQ6MjE1` = `ProductVariant:215`);
- `item_name`, `item_category` = základné (slovenské) názvy Saleoru vo všetkých 12 trhoch;
- `item_brand` = výrobca, `item_variant` = verejný kód variantu, keď sa líši od názvu;
- `price` = jednotková cena bez DPH (`net`), `value` = súčet `price × quantity`, `currency` = mena trhu.
  Kde web cenu bez DPH nemá (výpisy kategórií čítajú len cenu s DPH), položka cenu nemá a udalosť nemá `value`.

| udalosť             | kedy                                                                                                                          | čo navyše                                                                                               |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `view_item_list`    | výpis produktov sa zobrazí (kategória, vyhľadávanie, značka, kolekcia, rozmer pneumatiky; znova pri inej strane alebo filtri) | `item_list_id`, `item_list_name` (kategória: `category:<slug>` a jej slovenský názov), položky bez ceny |
| `select_item`       | klik na fotku alebo názov karty vo výpise                                                                                     | ten istý zoznam, `index` = poradie na karte                                                             |
| `view_item`         | stránka produktu (zvolený variant, inak prvý)                                                                                 | cena bez DPH, `quantity: 1`                                                                             |
| `add_to_cart`       | potvrdené pridanie (stránka produktu, karta vo výpise, konfigurátor nosičov) a zvýšenie počtu v košíku                        | pridané kusy                                                                                            |
| `remove_from_cart`  | odstránenie riadku alebo zníženie počtu v košíku                                                                              | odobraté kusy                                                                                           |
| `view_cart`         | otvorenie zásuvky košíka (aj samočinne po pridaní) a stránka `/cart`                                                          | všetky riadky                                                                                           |
| `begin_checkout`    | pokladňa sa otvorí s tovarom                                                                                                  | všetky riadky, `coupon`                                                                                 |
| `add_shipping_info` | zákazník príde na krok Platba so zvolenou dopravou                                                                            | `shipping_tier` = slovenský názov základnej dopravy (dobierka sa hlási pod svojou základnou dopravou)   |
| `add_payment_info`  | zákazník odošle platbu (karta, peňaženka, dobierka, nulová suma)                                                              | `payment_type`: `online` alebo `cash_on_delivery`                                                       |

Kroky pokladne sa merajú raz pre košík v karte prehliadača (`sessionStorage`, kľúče `maky-ga4-once:*`): obnovenie
stránky, krok späť ani druhý pokus po zamietnutej karte nie je nový zákazník v pokladni.

Kód: `src/lib/analytics/ecommerce.ts` (tvar a odoslanie), `items.ts` (položky z košíka, pokladne, overeného
variantu), `checkout-events.ts`, `base-names.ts`; komponenty `src/ui/components/data-layer-event.tsx`,
`src/ui/components/plp/item-list-measurement.tsx`, hook `src/checkout/hooks/use-checkout-measurement.ts`. Testy:
`src/lib/analytics/funnel.test.ts`.

Súhlas: udalosti idú do `dataLayer` vždy, ako každá iná; čo z nich značky smú poslať, rozhoduje Consent Mode v GTM.
Voľba v cookie lište platí 12 mesiacov (stanovisko slovenského úradu k cookies), potom sa lišta spýta znova a do
odpovede je všetko `denied` (`src/lib/consent/stored-consent.ts`).

Pre GTM: GA4 udalosti s názvami vyššie, „Odoslať údaje elektronického obchodu“ z `dataLayer`. Remarketing Google
Ads môže čítať `view_item`, `add_to_cart` a `purchase` (rovnaké `item_id` ako feed).
