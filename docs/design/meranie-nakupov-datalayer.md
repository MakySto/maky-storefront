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

## Úroveň 2 (do 31. 12.)

Lievik `view_item_list`, `select_item`, `view_item`, `add_to_cart`, `remove_from_cart`, `view_cart`,
`begin_checkout`, `add_shipping_info`, `add_payment_info` s rovnakým tvarom `items`. Ďalší PR.
