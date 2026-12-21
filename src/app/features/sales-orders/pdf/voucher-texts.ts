/**
 * Fixed texts printed on vouchers, taken over from the old app (kreola-tops).
 * `{company}` is replaced by the company's name. Rodrigues variants are used
 * when the product name contains "rodrigues".
 */
export const VOUCHER_TEXTS = {
  arrival: [
    'Upon your arrival at SSR International Airport, please report to the {company} counters according to your booking type:',
    '• Collective Transfers: Please proceed to Counter No. 18 or 19.',
    '• Private Transfers: Please proceed to Counter No. 8.',
    '',
    "À votre arrivée à l'aéroport international SSR, veuillez vous présenter aux comptoirs {company} selon votre type de réservation :",
    '• Transferts Collectifs : Veuillez vous diriger vers les comptoirs n° 18 ou 19.',
    '• Transferts Privés : Veuillez vous présenter au comptoir n° 8.',
    '',
    "Emergency Contact / Numéro d'urgence : +230 5940 9800",
  ],
  departure: [
    'To ensure a smooth journey, departure transfers are typically arranged 4 hours before takeoff. Our {company} representative will contact you 24 hours prior to departure to provide your finalized pickup time.',
    '',
    "Afin de garantir la fluidité de votre voyage, les transferts sont normalement prévus 4 heures avant le décollage. Notre représentant {company} vous contactera 24 heures avant votre départ pour vous confirmer l'heure exacte de votre prise en charge.",
  ],
  inter: [
    'Inter-hotel transfers are usually organized around 12:00 (12h00). Please contact your {company} Representative to re-confirm your exact pick-up time.',
    '',
    "Les transferts inter-hôtels sont généralement organisés vers 12h00. Veuillez contacter votre représentant {company} pour reconfirmer l'heure exacte de votre prise en charge.",
  ],
  service: [
    "1. Présentez ce reçu au guide / chauffeur le jour de l'excursion. / Present this voucher to your guide/driver on excursion day.",
    "2. En cas de force majeure, nous nous réservons le droit d'annuler une excursion. / {company} reserves itself the right to cancel an excursion in case beyond our control.",
    "3. Clause d'annulation / Cancellation clause :",
    '    Même jour / Same day = 100%',
    "    Jour / Day(-1) = 50% de frais d'annulation / 50% cancellation fee",
  ],
  rodrigues: {
    provider: 'Prestataire / Service Provider: Rodrigues 2000 Tours Ltd',
    meetAndGreet: 'Accueil et transfert par / Meet & Greet and transfer by 2000 Tours',
    returnTransfer: [
      "Le représentant local confirmera l'horaire du transfert retour, qui s'effectuera environ 3 heures avant le décollage du vol.",
      'The local representative will confirm the schedule for your return transfer, which will take place approximately 3 hours before your flight departure.',
    ],
    excursion: [
      "La date exacte de l'excursion ainsi que l'horaire seront confirmés sur place par le représentant local / Exact date and time will be confirmed on site by the local representative",
      'Représentant Local / Local representative : Rodrigues 2000 Tours Ltd',
    ],
    contacts: [
      "Numéro d'agence / Agency Number: +230 831 47 03",
      "En cas d'urgence / In case of emergency: +230 57 65 21 00 (après 18h00, heure locale) / (after 6:00 PM local time)",
    ],
  },
};
