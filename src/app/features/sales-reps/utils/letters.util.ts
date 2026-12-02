import { LetterLanguage } from '../../reservations/models/reservation.model';

/**
 * Guest letters (arrival welcome / departure pickup) with built-in texts in
 * several languages. A company can override any text with
 * companies/{id}.letterTexts.{arrival|departure}.{EN|FR|…}.
 *
 * Placeholders: {guest} {hotel} {company} {rep} {repPhone}
 *               {meetingDate} {meetingTime} {meetingLocation}
 *               {date} {pickupTime} {flight} {flightTime} {remarks}
 */

export const LETTER_LANGUAGES: { value: LetterLanguage; label: string }[] = [
  { value: 'EN', label: 'English' },
  { value: 'FR', label: 'Français' },
  { value: 'DE', label: 'Deutsch' },
  { value: 'IT', label: 'Italiano' },
  { value: 'ES', label: 'Español' },
];

export type LetterKind = 'arrival' | 'departure';

export type LetterTexts = Partial<Record<LetterKind, Partial<Record<LetterLanguage, string>>>>;

const DEFAULTS: Record<LetterKind, Record<LetterLanguage, string>> = {
  arrival: {
    EN: `Dear {guest},

Welcome! We hope you had a pleasant journey.

Your representative {rep} will be happy to meet you on {meetingDate} at {meetingTime} ({meetingLocation}) to present our excursions and answer your questions about your stay.

If you cannot make it, please call {repPhone}.

We wish you a wonderful holiday.
{company}`,
    FR: `Chère cliente, cher client {guest},

Bienvenue ! Nous espérons que vous avez fait bon voyage.

Votre représentant(e) {rep} sera heureux(se) de vous rencontrer le {meetingDate} à {meetingTime} ({meetingLocation}) pour vous présenter nos excursions et répondre à vos questions.

En cas d'empêchement, merci d'appeler le {repPhone}.

Nous vous souhaitons d'excellentes vacances.
{company}`,
    DE: `Liebe(r) {guest},

herzlich willkommen! Wir hoffen, Sie hatten eine angenehme Reise.

Ihr(e) Reiseleiter(in) {rep} freut sich, Sie am {meetingDate} um {meetingTime} ({meetingLocation}) zu treffen, um Ihnen unsere Ausflüge vorzustellen und Ihre Fragen zu beantworten.

Falls Sie verhindert sind, rufen Sie bitte {repPhone} an.

Wir wünschen Ihnen einen wunderschönen Urlaub.
{company}`,
    IT: `Gentile {guest},

benvenuti! Speriamo che abbiate fatto buon viaggio.

Il vostro rappresentante {rep} sarà lieto di incontrarvi il {meetingDate} alle {meetingTime} ({meetingLocation}) per presentarvi le nostre escursioni e rispondere alle vostre domande.

In caso di impedimento, chiamate il {repPhone}.

Vi auguriamo una splendida vacanza.
{company}`,
    ES: `Estimado/a {guest}:

¡Bienvenido/a! Esperamos que haya tenido un buen viaje.

Su representante {rep} estará encantado/a de reunirse con usted el {meetingDate} a las {meetingTime} ({meetingLocation}) para presentarle nuestras excursiones y responder a sus preguntas.

Si no puede asistir, llame al {repPhone}.

Le deseamos unas vacaciones maravillosas.
{company}`,
  },
  departure: {
    EN: `Dear {guest},

We hope you enjoyed your stay. Here are the details of your departure transfer:

Date: {date}
Pickup time: {pickupTime} at {hotel}
Flight: {flight} at {flightTime}
{remarks}

Please be ready in the hotel lobby a few minutes before the pickup time. If anything changes, call {rep} on {repPhone}.

We wish you a safe journey home.
{company}`,
    FR: `Chère cliente, cher client {guest},

Nous espérons que votre séjour vous a plu. Voici les détails de votre transfert de départ :

Date : {date}
Heure de prise en charge : {pickupTime} à {hotel}
Vol : {flight} à {flightTime}
{remarks}

Merci d'être prêt(e) dans le hall de l'hôtel quelques minutes avant l'heure de prise en charge. En cas de changement, appelez {rep} au {repPhone}.

Nous vous souhaitons un bon retour.
{company}`,
    DE: `Liebe(r) {guest},

wir hoffen, Sie hatten einen schönen Aufenthalt. Hier die Details Ihres Abreisetransfers:

Datum: {date}
Abholung: {pickupTime} im {hotel}
Flug: {flight} um {flightTime}
{remarks}

Bitte seien Sie einige Minuten vor der Abholzeit in der Hotellobby bereit. Bei Änderungen rufen Sie {rep} unter {repPhone} an.

Wir wünschen Ihnen eine gute Heimreise.
{company}`,
    IT: `Gentile {guest},

speriamo che il soggiorno sia stato di vostro gradimento. Ecco i dettagli del vostro trasferimento di partenza:

Data: {date}
Orario di partenza dall'hotel: {pickupTime} – {hotel}
Volo: {flight} alle {flightTime}
{remarks}

Vi preghiamo di trovarvi nella hall qualche minuto prima. In caso di cambiamenti, chiamate {rep} al {repPhone}.

Vi auguriamo buon viaggio.
{company}`,
    ES: `Estimado/a {guest}:

Esperamos que haya disfrutado de su estancia. Estos son los detalles de su traslado de salida:

Fecha: {date}
Hora de recogida: {pickupTime} en {hotel}
Vuelo: {flight} a las {flightTime}
{remarks}

Por favor, esté listo/a en el vestíbulo unos minutos antes de la hora de recogida. Si algo cambia, llame a {rep} al {repPhone}.

Le deseamos un buen viaje de regreso.
{company}`,
  },
};

export function letterText(kind: LetterKind, language: LetterLanguage, overrides?: LetterTexts | null): string {
  return overrides?.[kind]?.[language] || DEFAULTS[kind][language] || DEFAULTS[kind].EN;
}

/** Fills {placeholders}; missing values become "—", and empty lines left by {remarks} are dropped. */
export function renderLetter(template: string, values: Record<string, string | null | undefined>): string {
  return template
    .replace(/\{(\w+)\}/g, (_, key: string) => {
      const v = values[key];
      return v === undefined || v === null || v === '' ? (key === 'remarks' ? '' : '—') : v;
    })
    .replace(/\n{3,}/g, '\n\n');
}

const DATE_LOCALES: Record<LetterLanguage, string> = {
  EN: 'en-GB',
  FR: 'fr-FR',
  DE: 'de-DE',
  IT: 'it-IT',
  ES: 'es-ES',
};

/** A date written out in the letter's language, e.g. "jeudi 4 décembre 2026". */
export function letterDate(date: Date | null | undefined, language: LetterLanguage): string | null {
  if (!date) return null;
  return new Intl.DateTimeFormat(DATE_LOCALES[language], {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date);
}
