# Odstúpenie od zmluvy, verzia `returns-v3`

Prevádzkový opis pre toho, kto formulár zapína, vypína alebo hľadá chybu. Znenie pre zákazníka je
v kóde, znenie potvrdenia a e-mailov v CMS (Nastavenia → „Formuláre: potvrdenie odstúpenia (nový formulár)“).

## Čo sa kde deje

1. Zákazník vyplní tri kroky. Kým nestlačí „Potvrdiť odstúpenie od zmluvy“, nevznikne nikde nič.
2. Kontrolu zostaví server. Prehliadač dostane iba zašifrovaný lístok (AES-256-GCM, platí 2 hodiny),
   ktorý nevie prečítať ani zmeniť.
3. Po potvrdení server najprv zapíše presné telo oznámenia do priečinka pokusov a až potom ho pošle do
   CMS. Zákazník vidí „Oznámenie sme prijali“ iba vtedy, keď to CMS dokázalo.
4. Keď odpoveď nepríde, nikto netvrdí ani úspech, ani neúspech. Web oznámenie dokončí sám s pôvodným
   číslom, časom a obsahom, aj keď zákazník stránku zavrel, odhlásil sa alebo sa proces reštartoval.
   Zákazník o tom vie pred potvrdením a stav si môže kedykoľvek overiť.

Všetko ide cez `POST /api/withdrawal`. V adresách, analytike ani logoch nie je nič z oznámenia.

## Nastavenia

| Premenná                                                                                                      | Hodnota                                                                 | Bez nej                                         |
| ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ----------------------------------------------- |
| `WITHDRAWAL_EXPERIENCE`                                                                                       | presne `returns-v3`                                                     | formulár sa neponúka, pozri „Predošlý formulár“ |
| `WITHDRAWAL_ATTEMPTS_DIR`                                                                                     | absolútna cesta **mimo priečinka vydania**, zapisovateľná procesom webu | nový formulár sa neponúka                       |
| `WITHDRAWAL_CASES`                                                                                            | presne `true` = zákazník vidí stav prípadu a môže sa opýtať na zvoz     | stav sa neukazuje, odstúpenie funguje rovnako   |
| `WITHDRAWAL_BACKEND_LIVE`                                                                                     | presne `true`                                                           | formulár sa neponúka, stránka s poučením ostáva |
| `PAYLOAD_CMS_URL`, `PAYLOAD_CF_ACCESS_CLIENT_ID`, `PAYLOAD_CF_ACCESS_CLIENT_SECRET`, `MAKY_FORMS_HMAC_SECRET` | ako doteraz                                                             | formulár sa neponúka                            |

| `MAKY_FORMS_HMAC_SECRET_PREVIOUS` | predošlý podpisový kľúč, iba počas jeho výmeny | pokusy zapečatené starým kľúčom sa nedajú otvoriť |

Zapnúť až keď `GET /api/health/ready` v CMS hlási `forms.withdrawalNotice.status: "ready"`. Zmena sa
prejaví po reštarte procesu, nové zostavenie netreba.

Vypnutie: `WITHDRAWAL_BACKEND_LIVE` zrušiť. Priečinok pokusov nechajte nastavený: už potvrdené oznámenia
web dokončí aj s vypnutým formulárom a zákazník si ich dohľadá.

### Predošlý formulár (`returns-v2`)

Jeho kontrakt vyžaduje v každom oznámení údaj, že tovar vyzdvihne predajca (`returnMethod:
"merchantPickup"`). Zákazník si to nevybral, preto web týmto formulárom už nové oznámenie neprijme. Skôr
prijaté záznamy, ich doklady a tlač sú v CMS a nič sa na nich nemení. Karta otvorená pred nasadením, ktorá
nepozná výsledok svojho oznámenia, ho môže zopakovať s rovnakým číslom a obsahom.

**Dôsledok pre nasadenie:** kým nie je nastavené `returns-v3`, stránka ponúka iba e-mail, poštu a vzor na
tlač. Ak je pred nasadením naživo doterajší formulár, treba nový zapnúť v tom istom kroku.

Celé poradie nasadenia a návratu je v CMS repozitári, `docs/runbooks/odstupenie-v3.md`.

## Priečinok pokusov

- Vlastník je používateľ procesu webu, práva `0700`, súbory `0600`, obsah je zašifrovaný.
- Nedokončený pokus sa nikdy nezmaže podľa veku. Zmizne, až keď ho CMS potvrdí alebo ho uzavrie človek.
  Dokončený pokus už obsah oznámenia nemá a web ho zmaže po 72 hodinách.
- Priečinok musí byť na disku, ktorý prežije reštart aj nasadenie (nie `/tmp`). Živý proces a proces mosta
  pri nasadení používajú ten istý, preto si pokusy rezervujú súborom `.lease` na 5 minút.
- Nesmie byť v priečinku vydania ani v zálohe dostupnej verejne. Pri viacerých serveroch musí byť
  spoločný, inak druhý server pokus nenájde.

### Dokončenie bez zákazníka

Každú minútu web prejde pokusy staršie ako minúta. Najprv sa CMS spýta, či oznámenie má. Iba keď CMS
odpovie `WITHDRAWAL_NOT_FOUND`, pošle tie isté bajty. Odstup medzi pokusmi rastie od 1 minúty po 6 hodín,
spolu najviac 20 pokusov (asi 3 dni). Potom, pri konflikte alebo pri trvalom odmietnutí ho nechá človeku.
Oznámenie, ktoré CMS preukázateľne odmietlo a zákazník o tom vie, sa neskôr už neposiela.

Kontrola pre obsluhu (heslo je `REVALIDATE_SECRET`, bez neho odpovie 404):

```bash
curl -sS -H @/cesta/k/hlavicke http://127.0.0.1:3000/api/internal/withdrawal-attempts
```

Vráti čas merania, počty (otvorené, čerstvé, staršie ako hodina, staršie ako 30 dní, zastavené,
nečitateľné), stav pracovníka a pri každom probléme, kto ho rieši. Nečitateľný priečinok nie je nula, má
`"store":"error"`. HTTP 503 znamená, že niekto má niečo urobiť. V odpovedi nie je obsah oznámenia ani meno.

Zastavené oznámenie nájdite v CMS podľa `submissionId` a rozhodnite:

```bash
# príčina je odstránená, web má pokračovať s rovnakým obsahom
curl -sS -X POST -H @/cesta/k/hlavicke -H 'content-type: application/json' \
  -d '{"submissionId":"…","decision":"retry"}' http://127.0.0.1:3000/api/internal/withdrawal-attempts
# oznámenie sa vybavilo inak; jeho obsah sa na webe natrvalo zmaže
#   "decision":"close"
```

### Výmena podpisového kľúča

1. Doterajšiu hodnotu dajte do `MAKY_FORMS_HMAC_SECRET_PREVIOUS`, novú do `MAKY_FORMS_HMAC_SECRET`, v tom
   istom okne aj v CMS, a reštartujte web.
2. Pokusy zapečatené starým kľúčom web otvorí starým a do CMS ich podpíše novým.
3. `MAKY_FORMS_HMAC_SECRET_PREVIOUS` zmažte, až keď kontrola vyššie hlási `"previousKey":0` a
   `"unreadable":0`. Oznámenia uložené v CMS výmena neovplyvní.

## Čo sledovať

| Log alebo kontrola                                | Čo znamená                                                                                                                                                              |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `[withdrawal] form=off` pri štarte                | formulár sa neponúka, dôvod je na ďalšom riadku, iba názvy nastavení                                                                                                    |
| `node scripts/checks/withdrawal.mjs`              | iba číta verejnú stránku. Skončí chybou, keď prvý krok chýba aj pri HTTP 200. S nastaveniami prenosu porovná aj pripravenosť CMS a vypíše počty nedokončených prípadov. |
| `[withdrawal] experience=… attempts=unusable`     | priečinok pokusov chýba alebo sa doň nedá zapisovať                                                                                                                     |
| `[withdrawal] unsettled-attempts {"open":n,…}`    | každú hodinu: potvrdené oznámenia bez dôkazu z CMS a čo s nimi treba                                                                                                    |
| `[withdrawal] attempts-recovery {"finished":n,…}` | web práve dokončil alebo skúsil dokončiť oznámenia bez zákazníka                                                                                                        |
| `[withdrawal] attempts-recovery-failed`           | priečinok pokusov sa nedá čítať alebo zapisovať                                                                                                                         |
| `[withdrawal] unreadable-attempt`                 | zmenil sa podpisový kľúč alebo je poškodený súbor                                                                                                                       |
| `GET /api/health/ready` v CMS                     | pripravenosť šablón, prenosu a nových podaní zvlášť                                                                                                                     |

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
