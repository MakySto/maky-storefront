import { getLocaleFromChannel, LOCALE_MAP } from "@/config/locale";

const sk = {
	support: "Zákaznícka podpora",
	heading: "Odpoveď na správu",
	hint: "Vašu odpoveď pridáme k pôvodnej správe. Tento odkaz môžete použiť iba raz. Neposielajte heslá ani údaje z platobnej karty.",
	label: "Vaša odpoveď",
	send: "Odoslať odpoveď",
	sending: "Odosielame…",
	received: "Ďakujeme. Vašu odpoveď sme pridali ku konverzácii.",
	invalid: "Napíšte odpoveď s dĺžkou najviac 10 000 znakov.",
	badLink:
		"Odkaz už nie je platný alebo ste ho už použili. Otvorte najnovší odkaz z e-mailu alebo nás kontaktujte.",
	noLink:
		"Táto stránka sa otvára iba z odkazu v e-maile. Ak ste odpoveď ešte neodoslali, otvorte odkaz z e-mailu znova.",
	blocked: "Príliš veľa pokusov. Skúste to znova o 15 minút.",
	unavailable: "Prijatie odpovede sa nepodarilo potvrdiť. Skúste rovnakú odpoveď odoslať znova.",
	off: "Odpovede sú momentálne nedostupné. Použite naše kontaktné údaje.",
	noJs: "Na odoslanie odpovede povoľte JavaScript a znova otvorte odkaz z e-mailu.",
	contact: "Kontaktovať podporu",
};

export type ReplyCopy = typeof sk;

const copy: Record<string, ReplyCopy> = {
	sk,
	cs: {
		support: "Zákaznická podpora",
		heading: "Odpověď na zprávu",
		hint: "Vaši odpověď přidáme k původní zprávě. Tento odkaz můžete použít jen jednou. Neposílejte hesla ani údaje z platební karty.",
		label: "Vaše odpověď",
		send: "Odeslat odpověď",
		sending: "Odesíláme…",
		received: "Děkujeme. Vaši odpověď jsme přidali do konverzace.",
		invalid: "Napište odpověď o délce nejvýše 10 000 znaků.",
		badLink:
			"Odkaz už není platný nebo jste ho již použili. Otevřete nejnovější odkaz z e-mailu nebo nás kontaktujte.",
		noLink:
			"Tato stránka se otevírá pouze z odkazu v e-mailu. Pokud jste odpověď ještě neodeslali, otevřete odkaz z e-mailu znovu.",
		blocked: "Příliš mnoho pokusů. Zkuste to znovu za 15 minut.",
		unavailable: "Přijetí odpovědi se nepodařilo potvrdit. Zkuste stejnou odpověď odeslat znovu.",
		off: "Odpovědi jsou momentálně nedostupné. Použijte naše kontaktní údaje.",
		noJs: "Pro odeslání odpovědi povolte JavaScript a znovu otevřete odkaz z e-mailu.",
		contact: "Kontaktovat podporu",
	},
	en: {
		support: "Customer support",
		heading: "Reply to a message",
		hint: "We’ll add your reply to the original conversation. This link can be used once. Please leave out passwords and payment card details.",
		label: "Your reply",
		send: "Send reply",
		sending: "Sending…",
		received: "Thank you. We’ve added your reply to the conversation.",
		invalid: "Enter a reply of up to 10,000 characters.",
		badLink:
			"This link is invalid or has already been used. Open the link in your most recent email or contact us.",
		noLink:
			"This page only opens from the link in your email. If you haven’t sent your reply yet, open the link in your email again.",
		blocked: "Too many attempts. Try again in 15 minutes.",
		unavailable: "We couldn’t confirm receipt. Try sending the same reply again.",
		off: "Replies are currently unavailable. Please use our contact details.",
		noJs: "Enable JavaScript and reopen the link in your email to send a reply.",
		contact: "Contact support",
	},
	de: {
		support: "Kundenservice",
		heading: "Auf eine Nachricht antworten",
		hint: "Ihre Antwort wird der ursprünglichen Unterhaltung hinzugefügt. Dieser Link ist nur einmal gültig. Bitte senden Sie keine Passwörter oder Kartendaten.",
		label: "Ihre Antwort",
		send: "Antwort senden",
		sending: "Wird gesendet…",
		received: "Danke. Wir haben Ihre Antwort der Unterhaltung hinzugefügt.",
		invalid: "Bitte geben Sie eine Antwort mit höchstens 10.000 Zeichen ein.",
		badLink:
			"Dieser Link ist ungültig oder wurde bereits verwendet. Öffnen Sie den Link in Ihrer letzten E-Mail oder kontaktieren Sie uns.",
		noLink:
			"Diese Seite öffnet sich nur über den Link in Ihrer E-Mail. Wenn Sie noch nicht geantwortet haben, öffnen Sie den Link in Ihrer E-Mail erneut.",
		blocked: "Zu viele Versuche. Bitte versuchen Sie es in 15 Minuten erneut.",
		unavailable: "Wir konnten den Eingang nicht bestätigen. Bitte senden Sie dieselbe Antwort erneut.",
		off: "Antworten sind zurzeit nicht möglich. Bitte nutzen Sie unsere Kontaktdaten.",
		noJs: "Aktivieren Sie JavaScript und öffnen Sie den Link in Ihrer E-Mail erneut, um zu antworten.",
		contact: "Kundenservice kontaktieren",
	},
	pl: {
		support: "Obsługa klienta",
		heading: "Odpowiedź na wiadomość",
		hint: "Dodamy odpowiedź do pierwotnej rozmowy. Tego linku można użyć tylko raz. Nie wysyłaj haseł ani danych karty płatniczej.",
		label: "Twoja odpowiedź",
		send: "Wyślij odpowiedź",
		sending: "Wysyłanie…",
		received: "Dziękujemy. Dodaliśmy odpowiedź do rozmowy.",
		invalid: "Wpisz odpowiedź o długości do 10 000 znaków.",
		badLink:
			"Link jest nieprawidłowy lub został już użyty. Otwórz link z ostatniego e-maila lub skontaktuj się z nami.",
		noLink:
			"Ta strona otwiera się tylko z linku w e-mailu. Jeśli odpowiedź nie została jeszcze wysłana, otwórz ponownie link z e-maila.",
		blocked: "Zbyt wiele prób. Spróbuj ponownie za 15 minut.",
		unavailable: "Nie udało się potwierdzić odbioru. Spróbuj ponownie wysłać tę samą odpowiedź.",
		off: "Wysyłanie odpowiedzi jest chwilowo niedostępne. Skorzystaj z naszych danych kontaktowych.",
		noJs: "Aby odpowiedzieć, włącz JavaScript i otwórz ponownie link z wiadomości e-mail.",
		contact: "Kontakt z obsługą klienta",
	},
	hu: {
		support: "Ügyfélszolgálat",
		heading: "Válasz az üzenetre",
		hint: "Válaszát az eredeti beszélgetéshez adjuk. A hivatkozás csak egyszer használható. Ne küldjön jelszót vagy bankkártyaadatokat.",
		label: "Válasza",
		send: "Válasz elküldése",
		sending: "Küldés…",
		received: "Köszönjük. Válaszát hozzáadtuk a beszélgetéshez.",
		invalid: "Írjon legfeljebb 10 000 karakter hosszú választ.",
		badLink:
			"A hivatkozás érvénytelen vagy már felhasználták. Nyissa meg a legutóbbi e-mailben kapott hivatkozást, vagy lépjen kapcsolatba velünk.",
		noLink:
			"Ez az oldal csak az e-mailben kapott hivatkozásról nyitható meg. Ha még nem küldte el a válaszát, nyissa meg újra az e-mailben kapott hivatkozást.",
		blocked: "Túl sok próbálkozás. Próbálja újra 15 perc múlva.",
		unavailable:
			"Nem sikerült megerősíteni a válasz beérkezését. Próbálja meg újra elküldeni ugyanazt a választ.",
		off: "A válaszküldés jelenleg nem érhető el. Kérjük, használja elérhetőségeinket.",
		noJs: "A válasz elküldéséhez engedélyezze a JavaScriptet, és nyissa meg újra az e-mailben kapott hivatkozást.",
		contact: "Kapcsolat az ügyfélszolgálattal",
	},
	it: {
		support: "Servizio clienti",
		heading: "Rispondi al messaggio",
		hint: "Aggiungeremo la tua risposta alla conversazione originale. Puoi usare questo link una sola volta. Non inviare password o dati della carta di pagamento.",
		label: "La tua risposta",
		send: "Invia risposta",
		sending: "Invio…",
		received: "Grazie. Abbiamo aggiunto la tua risposta alla conversazione.",
		invalid: "Scrivi una risposta di massimo 10.000 caratteri.",
		badLink: "Il link non è valido o è già stato utilizzato. Apri il link nell’ultima e-mail o contattaci.",
		noLink:
			"Questa pagina si apre solo dal link nell’e-mail. Se non hai ancora inviato la risposta, riapri il link nell’e-mail.",
		blocked: "Troppi tentativi. Riprova tra 15 minuti.",
		unavailable:
			"Non è stato possibile confermare la ricezione. Prova a inviare di nuovo la stessa risposta.",
		off: "Al momento non puoi rispondere. Usa i nostri recapiti.",
		noJs: "Per rispondere, attiva JavaScript e riapri il link nell’e-mail.",
		contact: "Contatta il servizio clienti",
	},
	fr: {
		support: "Service client",
		heading: "Répondre au message",
		hint: "Nous ajouterons votre réponse à la conversation initiale. Ce lien est à usage unique. Ne communiquez ni mots de passe ni coordonnées bancaires.",
		label: "Votre réponse",
		send: "Envoyer la réponse",
		sending: "Envoi en cours…",
		received: "Merci. Nous avons ajouté votre réponse à la conversation.",
		invalid: "Saisissez une réponse de 10 000 caractères maximum.",
		badLink:
			"Ce lien est invalide ou a déjà été utilisé. Ouvrez le lien du dernier e-mail ou contactez-nous.",
		noLink:
			"Cette page s’ouvre uniquement depuis le lien de l’e-mail. Si vous n’avez pas encore envoyé votre réponse, rouvrez le lien de l’e-mail.",
		blocked: "Trop de tentatives. Réessayez dans 15 minutes.",
		unavailable: "Nous n’avons pas pu confirmer la réception. Réessayez d’envoyer la même réponse.",
		off: "Les réponses sont momentanément indisponibles. Utilisez nos coordonnées.",
		noJs: "Pour répondre, activez JavaScript et rouvrez le lien de l’e-mail.",
		contact: "Contacter le service client",
	},
	es: {
		support: "Atención al cliente",
		heading: "Responder al mensaje",
		hint: "Añadiremos tu respuesta a la conversación original. Este enlace es de un solo uso. No envíes contraseñas ni datos de tu tarjeta.",
		label: "Tu respuesta",
		send: "Enviar respuesta",
		sending: "Enviando…",
		received: "Gracias. Hemos añadido tu respuesta a la conversación.",
		invalid: "Escribe una respuesta de hasta 10 000 caracteres.",
		badLink:
			"El enlace no es válido o ya se ha utilizado. Abre el enlace del último correo o ponte en contacto con nosotros.",
		noLink:
			"Esta página solo se abre desde el enlace del correo. Si aún no has enviado tu respuesta, vuelve a abrir el enlace del correo.",
		blocked: "Demasiados intentos. Vuelve a intentarlo en 15 minutos.",
		unavailable: "No pudimos confirmar la recepción. Intenta enviar de nuevo la misma respuesta.",
		off: "No se puede responder en este momento. Utiliza nuestros datos de contacto.",
		noJs: "Activa JavaScript y vuelve a abrir el enlace del correo para responder.",
		contact: "Contactar con atención al cliente",
	},
	ro: {
		support: "Serviciu clienți",
		heading: "Răspunde la mesaj",
		hint: "Vom adăuga răspunsul tău la conversația inițială. Poți folosi acest link o singură dată. Nu trimite parole sau datele cardului.",
		label: "Răspunsul tău",
		send: "Trimite răspunsul",
		sending: "Se trimite…",
		received: "Îți mulțumim. Am adăugat răspunsul tău la conversație.",
		invalid: "Scrie un răspuns de cel mult 10.000 de caractere.",
		badLink:
			"Linkul nu este valid sau a fost deja folosit. Deschide linkul din ultimul e-mail sau contactează-ne.",
		noLink:
			"Această pagină se deschide doar din linkul din e-mail. Dacă nu ai trimis încă răspunsul, redeschide linkul din e-mail.",
		blocked: "Prea multe încercări. Încearcă din nou peste 15 minute.",
		unavailable: "Nu am putut confirma primirea. Încearcă să trimiți din nou același răspuns.",
		off: "Răspunsurile sunt momentan indisponibile. Folosește datele noastre de contact.",
		noJs: "Pentru a răspunde, activează JavaScript și redeschide linkul din e-mail.",
		contact: "Contactează serviciul clienți",
	},
};

export function getReplyCopy(channel: string): ReplyCopy {
	return copy[LOCALE_MAP[getLocaleFromChannel(channel)].htmlLang];
}
