# Odstúpenie od zmluvy, verzia `returns-v3`

Prevádzkový opis pre toho, kto formulár zapína, vypína alebo hľadá chybu. Znenie pre zákazníka je
v kóde, znenie potvrdenia a e-mailov v CMS (Nastavenia → „Formuláre: potvrdenie odstúpenia (nový formulár)“).

## Čo sa kde deje

1. Zákazník vyplní tri kroky. Kým nestlačí „Potvrdiť odstúpenie od zmluvy“, nevznikne nikde nič.
2. Kontrolu zostaví server. Prehliadač dostane iba zašifrovaný lístok (AES-256-GCM, platí 2 hodiny),
   ktorý nevie prečítať ani zmeniť.
3. Po potvrdení server najprv zapíše presné telo oznámenia do priečinka pokusov a až potom ho pošle do
   CMS. Zákazník vidí „Oznámenie sme prijali“ iba vtedy, keď to CMS dokázalo.
4. Keď odpoveď nepríde, nikto netvrdí ani úspech, ani neúspech. Zákazník stav overí a pôvodné
   oznámenie sa dokončí s pôvodným číslom, časom a obsahom.

Všetko ide cez `POST /api/withdrawal`. V adresách, analytike ani logoch nie je nič z oznámenia.

## Nastavenia

| Premenná                                                                                                      | Hodnota                                                                  | Bez nej                                             |
| ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | --------------------------------------------------- |
| `WITHDRAWAL_EXPERIENCE`                                                                                       | nenastavené alebo `returns-v2` = doterajší formulár, `returns-v3` = nový | doterajší formulár. Neznáma hodnota formulár vypne. |
| `WITHDRAWAL_ATTEMPTS_DIR`                                                                                     | absolútna cesta **mimo priečinka vydania**, zapisovateľná procesom webu  | nový formulár sa neponúka                           |
| `WITHDRAWAL_BACKEND_LIVE`                                                                                     | presne `true`                                                            | formulár sa neponúka, stránka s poučením ostáva     |
| `PAYLOAD_CMS_URL`, `PAYLOAD_CF_ACCESS_CLIENT_ID`, `PAYLOAD_CF_ACCESS_CLIENT_SECRET`, `MAKY_FORMS_HMAC_SECRET` | ako doteraz                                                              | formulár sa neponúka                                |

Zapnúť až keď `GET /api/health/ready` v CMS hlási `forms.withdrawalNotice.status: "ready"`. Zmena sa
prejaví po reštarte procesu, nové zostavenie netreba.

Vypnutie: `WITHDRAWAL_EXPERIENCE` späť na `returns-v2` alebo `WITHDRAWAL_BACKEND_LIVE` zrušiť.
Priečinok pokusov nechajte nastavený, aby sa už potvrdené oznámenia dali dohľadať a dokončiť.

## Priečinok pokusov

- Vlastník je používateľ procesu webu, práva `0700`, súbory `0600`, obsah je zašifrovaný.
- Nedokončený pokus sa drží 30 dní, dokončený 72 hodín. Čistí ho sám web každú hodinu.
- Nesmie byť v priečinku vydania ani v zálohe dostupnej verejne. Pri viacerých serveroch musí byť
  spoločný, inak druhý server pokus nenájde.
- Pred výmenou `MAKY_FORMS_HMAC_SECRET` počkajte, kým log hlási `"unsettled":0`. Staršie pokusy sa po
  výmene nedajú prečítať (`[withdrawal] unreadable-attempt`). Oznámenia uložené v CMS to neovplyvní.

## Čo sledovať

| Log alebo kontrola                                                  | Čo znamená                                                                                            |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `[withdrawal] form=off` pri štarte                                  | formulár sa neponúka, dôvod je na ďalšom riadku, iba názvy nastavení                                  |
| `[withdrawal] experience=… attempts=unusable`                       | priečinok pokusov chýba alebo sa doň nedá zapisovať                                                   |
| `[withdrawal] unsettled-attempts {"unsettled":n,"oldestMinutes":m}` | potvrdené oznámenia bez dôkazu z CMS. Viac ako 0 dlhšie než 60 minút treba preveriť v CMS podľa času. |
| `[withdrawal] unreadable-attempt`                                   | zmenil sa podpisový kľúč alebo je poškodený súbor                                                     |
| stránka `/sk/odstupenie-od-zmluvy`                                  | samotné HTTP 200 nestačí. Kontrola má hľadať text „Pokračovať na výber“.                              |
| `GET /api/health/ready` v CMS                                       | pripravenosť šablón, prenosu a nových podaní zvlášť                                                   |

Dohľad nikdy neposiela skúšobné oznámenie do produkcie a nič sám nezapína.

## Súbor cookie a osobné údaje

`maky_withdrawal` je náhodný kľúč prehliadača (httpOnly, 30 dní). Vznikne až pri prechode na kontrolu a
slúži iba na dohľadanie vlastného oznámenia. Nie je na meranie ani reklamu. Patrí do prehľadu
nevyhnutných súborov cookie.

## Text a verzia poučenia

Každé oznámenie nesie verziu poučenia `withdrawal-sk-v3`. Test `notice-form.test.ts` drží odtlačok
textu: pri zmene poučenia treba novú verziu v `src/lib/withdrawal/notice/notice.ts`, rovnakú verziu v CMS
a nový odtlačok.
