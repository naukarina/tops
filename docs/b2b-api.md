# TOPS2 B2B API (version 1)

Three Firebase callable functions for B2B partner accounts.

- Project: `kreola-tops-new`, region: `us-central1`
- Sign in with TOPS2's Firebase Auth, then call through the same Firebase app.
- The partner is taken from the signed-in account and is never part of a request.

```js
const app = initializeApp(tops2Config, 'tops2');
await signInWithEmailAndPassword(getAuth(app), email, password);
const getHotels = httpsCallable(getFunctions(app), 'b2bGetHotelsProxy');
const { data } = await getHotels({});
```

## b2bGetHotelsProxy

Request: `{}`

```json
{
  "version": 1,
  "countries": ["FR", "GB"],
  "hotels": [
    {
      "externalHotelId": "123",
      "name": "Example Hotel",
      "starRating": 5,
      "region": "NORTH",
      "description": "<p>A beachfront hotel...</p>",
      "cancellationPolicy": "<p>Free cancellation up to 14 days before arrival.</p>",
      "checkInOutPolicy": "<p>Check-in from 14:00, check-out until 11:00.</p>",
      "isGolfHotel": true,
      "golfIncluded": ["Unlimited green fees", "Buggy"],
      "golfExcluded": ["Caddie"],
      "golfPdf": {
        "name": "golf-programme.pdf",
        "size": 482113,
        "url": "https://firebasestorage.googleapis.com/..."
      },
      "factsheetPdf": {
        "name": "fact-sheet.pdf",
        "size": 210344,
        "url": "https://firebasestorage.googleapis.com/..."
      },
      "photos": [
        { "name": "pool.jpg", "url": "https://firebasestorage.googleapis.com/..." },
        { "name": "room.jpg", "url": "https://firebasestorage.googleapis.com/..." }
      ],
      "markets": [{ "id": 11, "country": "GB", "currency": "GBP" }]
    }
  ]
}
```

If there is more than one country in `countries`, let the user pick one and list only the hotels
that have a market there.

- `description`, `cancellationPolicy` and `checkInOutPolicy` are **HTML** (paragraphs, headings,
  lists, bold, italic, underline, links). Sanitize it before showing it, for example with DOMPurify.
- `region` is one of `NORTH`, `EAST`, `SOUTH`, `WEST`, `CENTRAL`, `SOUTH_EAST`, `SOUTH_WEST`,
  `NORTH_EAST`, `NORTH_WEST`.
- `golfIncluded`, `golfExcluded` and `golfPdf` are only filled for golf hotels
  (`isGolfHotel: true`); otherwise they are `[]`, `[]` and `null`. `size` is in bytes.
- `factsheetPdf` is the hotel's fact sheet (`null` if there is none). `photos` is the list of
  hotel photos in display order, the first one being the main photo (`[]` if there are none).
- `golfPdf.url`, `factsheetPdf.url` and the photo `url`s open the file directly. Treat them as
  the file's address: do not store them, ask for the list again when you need them.
- Anything TOPS does not know about a hotel is `null` (or empty), for example a hotel without a
  description yet. Content is maintained in the Hotels module of TOPS2.

## b2bGetPricesProxy

Request:

```json
{
  "externalHotelId": "123",
  "startDate": "2027-03-01",
  "endDate": "2027-03-03",
  "roomCandidates": [{ "id": 1, "paxes": [{ "id": 1, "age": 30 }, { "id": 2, "age": 8 }] }]
}
```

`endDate` is the check-out date. Response:

```json
{
  "version": 1,
  "externalHotelId": "123",
  "startDate": "2027-03-01",
  "endDate": "2027-03-03",
  "markets": [
    {
      "marketId": 11,
      "country": "GB",
      "currency": "GBP",
      "offers": [
        {
          "roomCandidateId": 1,
          "roomId": 5,
          "roomName": "Double Room",
          "mealPlan": "Breakfast",
          "isDiscounted": true,
          "promotion": "Early Bird Offer",
          "promotionType": null,
          "description": null,
          "discount": 10,
          "discountText": "10%",
          "price": 190,
          "breakdown": [
            {
              "date": "2027-03-01",
              "originalRoomPrice": 100,
              "roomPrice": 90,
              "roomFormula": null,
              "mealPlanName": "Breakfast",
              "mealPrice": 5,
              "mandatoryMeals": [],
              "total": 95
            }
          ]
        }
      ]
    }
  ]
}
```

- Use the entry in `markets` whose `marketId` matches the chosen country's market. With one
  country, use the first entry.
- One offer is one room x meal plan x promotion. `price` is the total for the whole stay, rounded
  up to a whole unit, in the market's `currency`. Do not recalculate it from `breakdown`.
- `roomCandidateId` is the `id` of the room you asked for.
- Fields without a value are `null`. `country` and `currency` can be `null` too.
- No availability: `markets` is empty, or its `offers` are.

## b2bGetFromPricesProxy

The cheapest price per hotel for the searched dates and rooms, for the hotel list ("from €X").
Call it after `b2bGetHotelsProxy`, so the list shows at once and the prices fill in.

Request:

```json
{
  "startDate": "2027-03-01",
  "endDate": "2027-03-03",
  "roomCandidates": [{ "id": 1, "paxes": [{ "id": 1, "age": 30 }, { "id": 2, "age": 30 }] }],
  "externalHotelIds": ["123", "456"]
}
```

`externalHotelIds` is optional, up to 100. Pass the hotels on screen (for example the page of 15),
not the whole list: each hotel is one price search in Kreola. Without it, all the partner's hotels
are priced (refused when there are more than 100). Hotels that are not the partner's are left out.
A stay is 1 to 60 nights.

Response:

```json
{
  "version": 1,
  "startDate": "2027-03-01",
  "endDate": "2027-03-03",
  "nights": 2,
  "hotels": [
    {
      "externalHotelId": "123",
      "status": "available",
      "markets": [
        {
          "marketId": 11,
          "country": "GB",
          "currency": "GBP",
          "price": 380,
          "pricePerNight": 190,
          "mealPlans": ["Room only"],
          "isDiscounted": true
        }
      ]
    },
    { "externalHotelId": "456", "status": "unavailable", "markets": [] }
  ]
}
```

- `price` is the whole stay for all rooms: for each room asked for, its cheapest offer, added up.
  It is the same price `b2bGetPricesProxy` gives for that room and meal plan.
  `pricePerNight` is `price` / `nights`, rounded up. `mealPlans` are the meal plans of those offers.
- Choose the market as in `b2bGetPricesProxy`.
- `status`: `available`; `unavailable` (no offer for every room); `error` (this hotel could not
  be priced now; show no price, the list still works).
- Results are kept for 15 minutes per partner, hotel, dates and guest ages, so asking again (for
  example when going back to the list) is fast and costs no Kreola search. The detailed prices
  of `b2bGetPricesProxy` are always live.
- With many hotels this can take several seconds: show the list first and a placeholder per price.

## b2bGetPricelistProxy

The partner's own pricelists for transfers, excursions and other services, in one list. Filter by
`category` in the portal. Only products on the partner's pricelists appear, with the partner's
prices. Request: `{}`

```json
{
  "version": 1,
  "tourOperatorId": "abc123",
  "pricelists": [
    {
      "id": "pl1",
      "name": "2027 EUR",
      "currency": "EUR",
      "periods": [
        {
          "validFrom": "2027-01-01",
          "validTo": "2027-12-31",
          "items": [
            {
              "productId": "p1",
              "name": "Airport transfer",
              "category": "AIRPORT TRANSFER",
              "unitType": "ADULT",
              "transferType": "PRIVATE",
              "vehicleCategory": "Sedan",
              "price": 25
            }
          ]
        }
      ]
    }
  ]
}
```

- A partner can have several pricelists, for example one per currency. Use the pricelist of the
  currency the user works in, and the period that covers the service date.
- `category` is one of `AIRPORT TRANSFER`, `INTER HOTEL TRANSFER`, `EXCURSION TRANSFER`,
  `EXCURSION`, `CAR RENTAL`, `RODRIGUES`, `SHUTTLE`, `WEDDING`, `ELSE`.
- `unitType` is `ADULT`, `CHILD`, `INFANT` or `UNIT` (the price is per that unit);
  `transferType` is `SIC` or `PRIVATE`. Both can be `null`.
- Dates are in Mauritius time. Periods that have ended are not returned. No pricelist means
  `pricelists` is empty.

## Errors

| Code | Meaning |
|---|---|
| `functions/unauthenticated` | Not signed in |
| `functions/permission-denied` | Not an active B2B account, the hotel is not the partner's, or the partner has no pricelist access |
| `functions/invalid-argument` | Missing fields, invalid dates, more than 5 rooms or 6 guests per room, or too many hotels |
| `functions/resource-exhausted` | Rate limit reached; show the message, do not retry automatically |
| `functions/internal` | Kreola could not be reached or returned an error |

## Limits

Per user: 30 price searches per minute and 1,000 per day (UTC); 20 "from" price requests per minute
and 500 per day; 10 hotel list and 10 pricelist requests per minute.

## Changes

New fields may be added at any time, so ignore fields you do not know. Renaming or removing a
field raises `version`.
