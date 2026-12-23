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
| `WITHDRAWAL_CASES`                                                                                            | presne `true` = zákazník vidí stav prípadu a môže sa opýtať na zvoz      | stav sa neukazuje, odstúpenie funguje rovnako       |
| `WITHDRAWAL_BACKEND_LIVE`                                                                                     | presne `true`                                                            | formulár sa neponúka, stránka s poučením ostáva     |
| `PAYLOAD_CMS_URL`, `PAYLOAD_CF_ACCESS_CLIENT_ID`, `PAYLOAD_CF_ACCESS_CLIENT_SECRET`, `MAKY_FORMS_HMAC_SECRET` | ako doteraz                                                              | formulár sa neponúka                                |

Zapnúť až keď `GET /api/health/ready` v CMS hlási `forms.withdrawalNotice.status: "ready"`. Zmena sa
prejaví po reštarte procesu, nové zostavenie netreba.

Vypnutie: `WITHDRAWAL_EXPERIENCE` späť na `returns-v2` alebo `WITHDRAWAL_BACKEND_LIVE` zrušiť.
Priečinok pokusov nechajte nastavený, aby sa už potvrdené oznámenia dali dohľadať a dokončiť.

Celé poradie nasadenia a návratu je v CMS repozitári, `docs/runbooks/odstupenie-v3.md`.

## Priečinok pokusov

- Vlastník je používateľ procesu webu, práva `0700`, súbory `0600`, obsah je zašifrovaný.
- Nedokončený pokus sa drží 30 dní, dokončený 72 hodín. Čistí ho sám web každú hodinu.
- Nesmie byť v priečinku vydania ani v zálohe dostupnej verejne. Pri viacerých serveroch musí byť
  spoločný, inak druhý server pokus nenájde.
- Pred výmenou `MAKY_FORMS_HMAC_SECRET` počkajte, kým log hlási `"unsettled":0`. Staršie pokusy sa po
  výmene nedajú prečítať (`[withdrawal] unreadable-attempt`). Oznámenia uložené v CMS to neovplyvní.

## Čo sledovať

| Log alebo kontrola                                                  | Čo znamená                                                                                                                                                              |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `[withdrawal] form=off` pri štarte                                  | formulár sa neponúka, dôvod je na ďalšom riadku, iba názvy nastavení                                                                                                    |
| `node scripts/checks/withdrawal.mjs`                                | iba číta verejnú stránku. Skončí chybou, keď prvý krok chýba aj pri HTTP 200. S nastaveniami prenosu porovná aj pripravenosť CMS a vypíše počty nedokončených prípadov. |
| `[withdrawal] experience=… attempts=unusable`                       | priečinok pokusov chýba alebo sa doň nedá zapisovať                                                                                                                     |
| `[withdrawal] unsettled-attempts {"unsettled":n,"oldestMinutes":m}` | potvrdené oznámenia bez dôkazu z CMS. Viac ako 0 dlhšie než 60 minút treba preveriť v CMS podľa času.                                                                   |
| `[withdrawal] unreadable-attempt`                                   | zmenil sa podpisový kľúč alebo je poškodený súbor                                                                                                                       |
| `GET /api/health/ready` v CMS                                       | pripravenosť šablón, prenosu a nových podaní zvlášť                                                                                                                     |

Dohľad nikdy neposiela skúšobné oznámenie do produkcie a nič sám nezapína. Časovač, ktorý kontrolu spúšťa
každých 15 minút, je v `scripts/ops/systemd/maky-withdrawal-check.*` a inštaluje ho človek.

## Stav prípadu, zvoz a vrátenie platby

Stránka `/sk/odstupenie-od-zmluvy/stav` a časť v detaile objednávky. Údaje vlastní CMS, web ich iba ukáže.

- Zákazník ich vidí tromi spôsobmi: hneď po podaní v tom istom prehliadači, prihlásený vo svojej
  objednávke, alebo cez odkaz z e-mailu.
- Kľúč v odkaze je za `#`, takže sa neposiela serveru ani analytike. Stránka ho hneď odstráni z adresy a
  vymení za cookie `maky_withdrawal_case` (httpOnly, 24 hodín). Odkaz sa dá v CMS zrušiť.
- Otvorenie stránky nič nemení. Opýtať sa na zvoz, prijať alebo odmietnuť ponuku je vždy tlačidlo.
- Vypnutie na webe alebo v CMS nemá vplyv na podanie, potvrdenie, tlač ani na dokončenie pokusu.

## Súbor cookie a osobné údaje

`maky_withdrawal` je náhodný kľúč prehliadača (httpOnly, 30 dní). Vznikne až pri prechode na kontrolu a
slúži iba na dohľadanie vlastného oznámenia. `maky_withdrawal_case` (httpOnly, 24 hodín) vznikne až
otvorením odkazu na stav. Ani jeden nie je na meranie ani reklamu. Oba sú v slovenskom
prehľade na stránke Cookies.

## Text a verzia poučenia

Každé oznámenie nesie verziu poučenia `withdrawal-sk-v3`. Test `notice-form.test.ts` drží odtlačok
textu: pri zmene poučenia treba novú verziu v `src/lib/withdrawal/notice/notice.ts`, rovnakú verziu v CMS
a nový odtlačok.
