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
      "markets": [{ "id": 11, "country": "GB", "currency": "GBP" }]
    }
  ]
}
```

`countries` are the partner's countries. With more than one, let the user pick a country and
list only the hotels that have a market in it.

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
| `functions/invalid-argument` | Missing fields, or more than 5 rooms or 6 guests per room |
| `functions/resource-exhausted` | Rate limit reached; show the message, do not retry automatically |
| `functions/internal` | Kreola could not be reached or returned an error |

## Limits

Per user: 30 price searches per minute and 1,000 per day (UTC), 10 hotel list and 10 pricelist requests per minute.

## Changes

New fields may be added at any time, so ignore fields you do not know. Renaming or removing a
field raises `version`.
