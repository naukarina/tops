import { onCall, onRequest, HttpsError, CallableRequest } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { randomUUID } from 'crypto';
// --- ADDED ---
import { onDocumentCreated, onDocumentUpdated } from 'firebase-functions/v2/firestore';
import axios from 'axios';
import { defineSecret } from 'firebase-functions/params';
import {
  CREDIT_NOTE_SEQUENCE,
  GROUP_INVOICE_SEQUENCE,
  PURCHASE_ORDER_SEQUENCE,
  assignOrderNumber,
  assignSequenceNumber,
} from './order-number';
import { createTokenCache } from './kreola-token';
import { B2bFile, B2bHotelContent, toHotelContent, toHotelsResponse, toPricesResponse } from './b2b-response';
import { isVisibleDoc, mauritiusDate, toPricelistResponse } from './b2b-pricelist';
import {
  HotelFromPrice,
  TtlCache,
  cheapestPerMarket,
  createLimiter,
  nightsBetween,
  toFromPricesResponse,
} from './b2b-from-prices';
import { DAY_MS, Limit, MINUTE_MS, consumeRateLimit } from './rate-limit';
import { PartnerApiError, checkAccess, listHotels, listTourOperators } from './partner-api';
// --- END ADD ---

admin.initializeApp();

// Define an interface for the expected data payload
interface CreateUserData {
  email: string;
  password?: string; // Make password dynamic from the form
  displayName: string;
  permissions: Record<string, string>;
  companyId: string;
  companyName: string;
  companyType: string; // e.g., { 'products': 'write', 'partners': 'read' }
  isActive: boolean;
  roles?: string[]; // e.g. ['salesrep']; 'superadmin' only from a platform admin
  phone?: string | null;
  // Present when creating a B2B partner account (bound to one Kreola merchant)
  b2bMerchant?: { id: number; externalMerchantId: string; name: string };
}

// B2B partner accounts carry the merchant they are bound to on their users/{uid} doc.
async function getCallerProfile(uid: string) {
  const snap = await admin.firestore().collection('users').doc(uid).get();
  return snap.data() as
    | {
        b2bMerchantId?: number;
        b2bExternalMerchantId?: string;
        documentStatus?: string;
        isActive?: boolean;
        companyId?: string | null;
        roles?: string[];
        permissions?: Record<string, string>;
      }
    | undefined;
}

// Same notion of "inactive" as firestore.rules (isActive()).
function isInactiveProfile(profile: { isActive?: boolean; documentStatus?: string }): boolean {
  return profile.isActive === false || profile.documentStatus === 'INACTIVE';
}

// Internal staff only: B2B partners must never reach the unrestricted merchant/price proxies.
async function assertInternalUser(request: CallableRequest): Promise<void> {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Must be authenticated.');
  }
  const profile = await getCallerProfile(request.auth.uid);
  if (!profile || profile.b2bMerchantId != null || isInactiveProfile(profile)) {
    throw new HttpsError('permission-denied', 'Not allowed for this account.');
  }
}

// B2B partner accounts only; returns the merchant binding stored server-side.
async function getB2bBinding(request: CallableRequest) {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Must be authenticated.');
  }
  const profile = await getCallerProfile(request.auth.uid);
  if (
    !profile ||
    profile.b2bMerchantId == null ||
    !profile.b2bExternalMerchantId ||
    isInactiveProfile(profile)
  ) {
    throw new HttpsError('permission-denied', 'Not a B2B partner account.');
  }
  return {
    merchantId: profile.b2bMerchantId,
    externalMerchantId: profile.b2bExternalMerchantId,
  };
}

// Callable function to create a new user
export const createUser = onCall(async (request) => {
  await assertInternalUser(request);

  // 2. Destructure the exact keys
  const {
    email,
    displayName,
    companyId,
    companyName,
    companyType,
    permissions,
    b2bMerchant,
    roles,
    phone,
  }: CreateUserData = request.data;

  if (b2bMerchant && (b2bMerchant.id == null || !b2bMerchant.externalMerchantId)) {
    throw new HttpsError('invalid-argument', 'Invalid B2B merchant.');
  }
  const adminId = request.auth!.uid; // assertInternalUser guarantees auth

  // Same authority as firestore.rules for users/*: a platform admin, or a company user admin
  // creating accounts in their own company only.
  const caller = await getCallerProfile(adminId);
  const callerIsSuperAdmin = !!caller?.roles?.includes('superadmin');
  if (
    !callerIsSuperAdmin &&
    !(
      caller?.permissions?.['users'] === 'admin' &&
      !!caller.companyId &&
      caller.companyId === companyId
    )
  ) {
    throw new HttpsError(
      'permission-denied',
      'You are not allowed to create users for this company.',
    );
  }

  // Roles: plain strings, no duplicates; B2B partner accounts get none.
  const newRoles = b2bMerchant
    ? []
    : [...new Set((Array.isArray(roles) ? roles : []).filter((r) => typeof r === 'string' && r))];
  if (newRoles.includes('superadmin') && !callerIsSuperAdmin) {
    throw new HttpsError(
      'permission-denied',
      'Only a platform admin can grant the platform-admin role.',
    );
  }

  try {
    const adminUserRecord = await admin.auth().getUser(adminId);
    const adminName = adminUserRecord.displayName || 'Admin';

    // 3. Create the Auth User
    const userRecord = await admin.auth().createUser({
      email: email,
      password: 'asdf1234', // Default password
      displayName: displayName,
    });

    // 4. Create the Firestore Document
    const userDocRef = admin.firestore().collection('users').doc(userRecord.uid);

    // IF ANY OF THESE ARE UNDEFINED, THIS BLOCK WILL CRASH!
    await userDocRef.set({
      id: userRecord.uid,
      displayName: displayName,
      email: email,
      companyId: companyId ?? null,
      companyName: companyName ?? null,
      companyType: companyType ?? null,
      permissions: permissions || {},
      roles: newRoles,
      phone: typeof phone === 'string' && phone.trim() ? phone.trim() : null,
      ...(b2bMerchant
        ? {
            b2bMerchantId: b2bMerchant.id,
            b2bExternalMerchantId: b2bMerchant.externalMerchantId,
            b2bMerchantName: b2bMerchant.name ?? '',
          }
        : {}),
      documentStatus: 'ACTIVE',
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      createdBy: adminId,
      createdByName: adminName,
      updatedBy: adminId,
      updatedByName: adminName,
    });

    return { result: `Successfully created user ${email}` };
  } catch (error: any) {
    console.error('Error creating user:', error);
    throw new HttpsError('internal', error.message || 'Failed to create user.');
  }
});

// --- ADDED: Cloud Function to generate sequential order numbers ---
// One sequence per company (see order-number.ts). The old global
// counters/salesOrders document is no longer used.
export const generateOrderNumber = onDocumentCreated('sales-orders/{orderId}', async (event) => {
  const snapshot = event.data;
  if (!snapshot) {
    console.log('No data associated with the event');
    return;
  }

  try {
    const orderNumber = await assignOrderNumber(admin.firestore(), snapshot.ref);
    if (orderNumber !== null) {
      console.log(`Order number ${orderNumber} set for ${snapshot.id}`);
    }
  } catch (error) {
    console.error('Error generating order number:', error);
    throw error; // let the trigger retry if retries are enabled
  }
});

// Credit-note numbers: their own sequence per company.
export const generateCreditNoteNumber = onDocumentCreated(
  'credit-notes/{creditNoteId}',
  async (event) => {
    const snapshot = event.data;
    if (!snapshot) return;
    try {
      await assignSequenceNumber(admin.firestore(), snapshot.ref, CREDIT_NOTE_SEQUENCE);
    } catch (error) {
      console.error('Error generating credit note number:', error);
      throw error;
    }
  },
);

// Purchase-order numbers: one sequence per company (see order-number.ts).
export const generatePurchaseOrderNumber = onDocumentCreated(
  'purchase-orders/{purchaseOrderId}',
  async (event) => {
    const snapshot = event.data;
    if (!snapshot) return;
    try {
      await assignSequenceNumber(admin.firestore(), snapshot.ref, PURCHASE_ORDER_SEQUENCE);
    } catch (error) {
      console.error('Error generating purchase order number:', error);
      throw error;
    }
  },
);

// Grouped-invoice numbers: given when the invoice is issued (drafts have none),
// so the issued invoices are numbered without gaps.
export const generateGroupInvoiceNumber = onDocumentUpdated(
  'group-invoices/{groupInvoiceId}',
  async (event) => {
    const after = event.data?.after;
    if (!after) return;
    if (after.get('status') !== 'ISSUED') return;
    const n = after.get('invoiceNumber');
    if (typeof n === 'number' && n > 0) return;
    try {
      await assignSequenceNumber(admin.firestore(), after.ref, GROUP_INVOICE_SEQUENCE);
    } catch (error) {
      console.error('Error generating grouped invoice number:', error);
      throw error;
    }
  },
);

// Kreola ERP API (prod and dev, same API shape, separate credentials).
// Credentials live in Firebase secrets, never in source:
//   firebase functions:secrets:set KREOLA_EMAIL
//   firebase functions:secrets:set KREOLA_PASSWORD
//   firebase functions:secrets:set KREOLA_DEV_EMAIL
//   firebase functions:secrets:set KREOLA_DEV_PASSWORD
type KreolaEnv = 'prod' | 'dev';
const KREOLA_URLS: Record<KreolaEnv, string> = {
  prod: 'https://api.kreola.mu', // no trailing slash: paths are appended as `/auth/...`
  dev: 'https://api.kreola-dev.com',
};
const KREOLA_EMAIL = defineSecret('KREOLA_EMAIL');
const KREOLA_PASSWORD = defineSecret('KREOLA_PASSWORD');
const KREOLA_DEV_EMAIL = defineSecret('KREOLA_DEV_EMAIL');
const KREOLA_DEV_PASSWORD = defineSecret('KREOLA_DEV_PASSWORD');
const kreolaOpts = {
  secrets: [KREOLA_EMAIL, KREOLA_PASSWORD, KREOLA_DEV_EMAIL, KREOLA_DEV_PASSWORD],
};

// Internal staff choose the environment per call; anything else means prod.
function getKreolaEnv(data: any): KreolaEnv {
  return data?.environment === 'dev' ? 'dev' : 'prod';
}

async function signInToKreola(env: KreolaEnv): Promise<string> {
  const creds =
    env === 'dev'
      ? { email: KREOLA_DEV_EMAIL.value(), password: KREOLA_DEV_PASSWORD.value() }
      : { email: KREOLA_EMAIL.value(), password: KREOLA_PASSWORD.value() };
  const res = await axios.post<{ access_token: string }>(`${KREOLA_URLS[env]}/auth/sign-in`, creds);
  return res.data.access_token;
}

// Reuses the token per environment instead of signing in on every call.
const kreolaTokens = createTokenCache(signInToKreola);

export const getRoomPricesProxy = onCall(kreolaOpts, async (request) => {
  await assertInternalUser(request);
  const env = getKreolaEnv(request.data);
  const { payload } = request.data;

  try {
    const response = await kreolaTokens.run(env, (token) =>
      axios.post(`${KREOLA_URLS[env]}/erp/availability`, payload, {
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
      }),
    );

    return response.data;
  } catch (error: any) {
    console.error('Proxy Error:', error.response?.data || error.message);
    throw new HttpsError(
      'internal',
      error.response?.statusText || 'API Error',
      error.response?.data,
    );
  }
});

export const getMerchantsProxy = onCall(kreolaOpts, async (request) => {
  await assertInternalUser(request);
  const env = getKreolaEnv(request.data);
  try {
    const response = await kreolaTokens.run(env, (token) =>
      axios.get(`${KREOLA_URLS[env]}/erp/merchants`, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      }),
    );
    return response.data;
  } catch (error: any) {
    console.error('Merchants Proxy Error:', error.response?.data || error.message);
    throw new HttpsError(
      'internal',
      error.response?.statusText || 'API Error',
      error.response?.data,
    );
  }
});

export const getMerchantHotelsProxy = onCall(kreolaOpts, async (request) => {
  await assertInternalUser(request);
  const env = getKreolaEnv(request.data);
  const { merchantId, countryCode } = request.data;

  try {
    const response = await kreolaTokens.run(env, (token) =>
      axios.get(`${KREOLA_URLS[env]}/erp/merchants/${merchantId}/hotels`, {
        // Only sent for merchants that operate in several countries
        params: countryCode ? { countryCode } : undefined,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      }),
    );
    return response.data;
  } catch (error: any) {
    console.error('Merchant Hotels Proxy Error:', error.response?.data || error.message);
    throw new HttpsError(
      'internal',
      error.response?.statusText || 'API Error',
      error.response?.data,
    );
  }
});

export const getMerchantHotelListProxy = onCall(kreolaOpts, async (request) => {
  await assertInternalUser(request);
  const env = getKreolaEnv(request.data);
  const { externalMerchantId } = request.data;

  try {
    // Now GET with a query param — was POST /merchants/hotel-list
    const response = await kreolaTokens.run(env, (token) =>
      axios.get(`${KREOLA_URLS[env]}/erp/hotel-list`, {
        params: { externalMerchantId },
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      }),
    );

    return response.data;
  } catch (error: any) {
    console.error('Hotel List Proxy Error:', error.response?.data || error.message);
    throw new HttpsError(
      'internal',
      error.response?.statusText || 'API Error',
      error.response?.data,
    );
  }
});

// --- B2B partner module -------------------------------------------------------
// The merchant is never taken from the request: it comes from the caller's users/{uid} doc,
// so a partner can only ever see the hotels and prices of their own merchant.
// Limits for outside users: partners' calls all end up on the Kreola API.
const B2B_HOTEL_LIMITS: Limit[] = [{ max: 10, windowMs: MINUTE_MS }];
const B2B_PRICE_LIMITS: Limit[] = [
  { max: 30, windowMs: MINUTE_MS },
  { max: 1000, windowMs: DAY_MS },
];
const B2B_PRICELIST_LIMITS: Limit[] = [{ max: 10, windowMs: MINUTE_MS }];
// One "from" price request makes one Kreola call per hotel
const B2B_FROM_PRICE_LIMITS: Limit[] = [
  { max: 20, windowMs: MINUTE_MS },
  { max: 500, windowMs: DAY_MS },
];
const B2B_FROM_PRICE_MAX_HOTELS = 100;
const B2B_FROM_PRICE_MAX_NIGHTS = 60;
const B2B_MAX_ROOMS = 5;
const B2B_MAX_GUESTS_PER_ROOM = 6;
const b2bOpts = { ...kreolaOpts, maxInstances: 5 };

async function enforceRateLimit(uid: string, action: string, limits: Limit[]): Promise<void> {
  if (!(await consumeRateLimit(admin.firestore(), `${uid}_${action}`, limits))) {
    throw new HttpsError('resource-exhausted', 'Too many requests. Please try again later.');
  }
}

async function getB2bHotels(merchantId: number): Promise<any[]> {
  const response = await kreolaTokens.run('prod', (token) =>
    axios.get(`${KREOLA_URLS.prod}/erp/merchants/${merchantId}/hotels`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    }),
  );
  return (response.data as any[]).filter((h) => h.active !== false);
}

// Country codes the merchant operates in, from /erp/merchants (countries: [{ country: 'GB' }])
async function getB2bCountries(merchantId: number): Promise<string[]> {
  const response = await kreolaTokens.run('prod', (token) =>
    axios.get(`${KREOLA_URLS.prod}/erp/merchants`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    }),
  );
  const merchant = (response.data as any[]).find((m) => Number(m.id) === Number(merchantId));
  const codes: string[] = (merchant?.countries ?? []).map((c: any) => c?.country).filter(Boolean);
  return [...new Set(codes)].sort();
}

// Download link of a hotel's PDF in Storage. It carries the file's own access token (the same
// kind of link the app gets from getDownloadURL), so partners need no Storage access.
type StoredHotelFile = { path?: string; name?: string; size?: number; url?: string };

// Only a file in this hotel's own folder
const isOwnFile = (partner: any, file: StoredHotelFile | null | undefined): file is StoredHotelFile =>
  !!file?.path && file.path.startsWith(`hotels/${partner.companyId}/${partner.id}/`);

// The link saved with the upload, or for older files one made from the file's token.
async function hotelFileLink(partner: any, pdf: StoredHotelFile | null | undefined): Promise<B2bFile | null> {
  if (!isOwnFile(partner, pdf)) return null;
  if (typeof pdf.url === 'string' && pdf.url) {
    return { name: pdf.name ?? 'file.pdf', size: Number(pdf.size) || 0, url: pdf.url };
  }
  const path = pdf.path!; // isOwnFile checked it
  const bucket = admin.storage().bucket();
  const file = bucket.file(path);
  const [metadata] = await file.getMetadata();
  let token = String(metadata.metadata?.firebaseStorageDownloadTokens ?? '').split(',')[0];
  if (!token) {
    token = randomUUID();
    await file.setMetadata({ metadata: { firebaseStorageDownloadTokens: token } });
  }
  return {
    name: pdf.name ?? 'file.pdf',
    size: Number(pdf.size) || Number(metadata.size) || 0,
    url: `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media&token=${token}`,
  };
}

// TOPS content of the merchant's hotels: Kreola's externalHotelId is the TOPS hotel partner id.
// A hotel TOPS does not know (or that is hidden or in another company) just has no content.
async function loadHotelContent(
  tourOperatorId: string,
  hotels: any[],
): Promise<Map<string, B2bHotelContent>> {
  const content = new Map<string, B2bHotelContent>();
  try {
    const db = admin.firestore();
    const ids = [...new Set(hotels.map((h) => String(h.externalHotelId ?? '')).filter(Boolean))];
    const companyId = (await db.collection('partners').doc(tourOperatorId).get()).get('companyId');

    for (let i = 0; i < ids.length; i += 100) {
      const docs = await db.getAll(...ids.slice(i, i + 100).map((id) => db.collection('partners').doc(id)));
      for (const doc of docs) {
        const data = doc.data();
        if (!data || data.type !== 'HOTEL' || !isVisibleDoc(data)) continue;
        if (companyId && data.companyId !== companyId) continue;
        const partner = { ...data, id: doc.id };
        const details = data.hotelDetails ?? {};
        const link = async (file: StoredHotelFile | null | undefined) => {
          try {
            return await hotelFileLink(partner, file);
          } catch (error: any) {
            console.error('B2B hotel file error:', doc.id, error.message);
            return null;
          }
        };
        content.set(
          doc.id,
          toHotelContent(partner, {
            golfPdf: details.isGolfHotel === true ? await link(details.golfPdf) : null,
            factsheetPdf: await link(details.factsheetPdf),
            // Photos keep the link saved with the upload
            photos: (Array.isArray(details.photos) ? details.photos : [])
              .filter((p: StoredHotelFile) => isOwnFile(partner, p) && typeof p.url === 'string' && p.url)
              .map((p: StoredHotelFile) => ({ name: p.name ?? 'photo', url: p.url! })),
          }),
        );
      }
    }
  } catch (error: any) {
    // The hotel list itself still works without the TOPS content
    console.error('B2B hotel content error:', error.message);
  }
  return content;
}

export const b2bGetHotelsProxy = onCall(b2bOpts, async (request) => {
  const { merchantId, externalMerchantId } = await getB2bBinding(request);
  await enforceRateLimit(request.auth!.uid, 'hotels', B2B_HOTEL_LIMITS);
  try {
    const [hotels, countries] = await Promise.all([
      getB2bHotels(merchantId),
      getB2bCountries(merchantId),
    ]);
    return toHotelsResponse(countries, hotels, await loadHotelContent(externalMerchantId, hotels));
  } catch (error: any) {
    console.error('B2B Hotels Error:', error.response?.data || error.message);
    throw new HttpsError('internal', error.response?.statusText || 'API Error');
  }
});

function assertRoomCandidates(roomCandidates: any[]): void {
  if (
    roomCandidates.length < 1 ||
    roomCandidates.length > B2B_MAX_ROOMS ||
    roomCandidates.some(
      (r: any) => !Array.isArray(r?.paxes) || r.paxes.length > B2B_MAX_GUESTS_PER_ROOM,
    )
  ) {
    throw new HttpsError(
      'invalid-argument',
      `A search allows up to ${B2B_MAX_ROOMS} rooms with ${B2B_MAX_GUESTS_PER_ROOM} guests each.`,
    );
  }
}

// Kreola availability for one hotel. The merchant always comes from the account binding.
async function fetchB2bAvailability(
  search: {
    externalMerchantId: string;
    externalHotelId: string;
    startDate: string;
    endDate: string;
    roomCandidates: any[];
  },
  timeoutMs?: number,
): Promise<any[]> {
  const response = await kreolaTokens.run('prod', (token) =>
    axios.post(`${KREOLA_URLS.prod}/erp/availability`, search, {
      timeout: timeoutMs,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
    }),
  );
  return response.data as any[];
}

export const b2bGetPricesProxy = onCall(b2bOpts, async (request) => {
  const { merchantId, externalMerchantId } = await getB2bBinding(request);
  const { externalHotelId, startDate, endDate, roomCandidates } = request.data ?? {};

  if (!externalHotelId || !startDate || !endDate || !Array.isArray(roomCandidates)) {
    throw new HttpsError('invalid-argument', 'Missing hotel, dates or room candidates.');
  }
  assertRoomCandidates(roomCandidates);
  await enforceRateLimit(request.auth!.uid, 'prices', B2B_PRICE_LIMITS);

  try {
    const hotels = await getB2bHotels(merchantId);
    const hotel = hotels.find((h) => String(h.externalHotelId) === String(externalHotelId));
    if (!hotel) {
      throw new HttpsError('permission-denied', 'Hotel not available for this partner.');
    }

    const raw = await fetchB2bAvailability({
      externalMerchantId,
      externalHotelId,
      startDate,
      endDate,
      roomCandidates,
    });
    return toPricesResponse({ externalHotelId, startDate, endDate }, hotel.hotelMarkets ?? [], raw);
  } catch (error: any) {
    if (error instanceof HttpsError) throw error;
    console.error('B2B Prices Error:', error.response?.data || error.message);
    throw new HttpsError('internal', error.response?.statusText || 'API Error');
  }
});

// "From" prices for the hotel list: the cheapest offer per hotel market for the searched dates
// and rooms. Kreola prices one hotel per call, so the calls are limited per instance, and each
// hotel's result is kept for 15 minutes (per merchant, hotel, dates and guest ages).
const kreolaFromPriceLimit = createLimiter(6);
const fromPriceCache = new TtlCache<HotelFromPrice>(15 * MINUTE_MS, 5000);

export const b2bGetFromPricesProxy = onCall({ ...b2bOpts, timeoutSeconds: 120 }, async (request) => {
  const { merchantId, externalMerchantId } = await getB2bBinding(request);
  const { startDate, endDate, roomCandidates, externalHotelIds } = request.data ?? {};

  const nights = nightsBetween(startDate, endDate);
  if (nights === null || !Array.isArray(roomCandidates)) {
    throw new HttpsError('invalid-argument', 'Missing or invalid dates (YYYY-MM-DD) or room candidates.');
  }
  if (nights < 1 || nights > B2B_FROM_PRICE_MAX_NIGHTS) {
    throw new HttpsError('invalid-argument', `A stay must be 1 to ${B2B_FROM_PRICE_MAX_NIGHTS} nights.`);
  }
  assertRoomCandidates(roomCandidates);
  if (externalHotelIds != null && (!Array.isArray(externalHotelIds) || externalHotelIds.length > B2B_FROM_PRICE_MAX_HOTELS)) {
    throw new HttpsError('invalid-argument', `externalHotelIds must be a list of up to ${B2B_FROM_PRICE_MAX_HOTELS} hotels.`);
  }
  await enforceRateLimit(request.auth!.uid, 'fromPrices', B2B_FROM_PRICE_LIMITS);

  let hotels: any[];
  try {
    hotels = await getB2bHotels(merchantId);
  } catch (error: any) {
    console.error('B2B From Prices Error:', error.response?.data || error.message);
    throw new HttpsError('internal', error.response?.statusText || 'API Error');
  }
  // Only the partner's own hotels; ids that are not theirs are left out
  if (Array.isArray(externalHotelIds)) {
    const wanted = new Set(externalHotelIds.map(String));
    hotels = hotels.filter((h) => wanted.has(String(h.externalHotelId)));
  } else if (hotels.length > B2B_FROM_PRICE_MAX_HOTELS) {
    throw new HttpsError('invalid-argument', 'Too many hotels: pass the externalHotelIds to price.');
  }

  const roomCandidateIds = roomCandidates.map((r: any) => r.id);
  const guests = JSON.stringify(roomCandidates.map((r: any) => [r.id, r.paxes.map((p: any) => p.age)]));
  const started = Date.now();
  let kreolaCalls = 0;

  const results = await Promise.all(
    hotels.map(async (hotel): Promise<HotelFromPrice> => {
      const externalHotelId = String(hotel.externalHotelId);
      const key = [externalMerchantId, externalHotelId, startDate, endDate, guests].join('|');
      const cached = fromPriceCache.get(key);
      if (cached) return cached;
      try {
        kreolaCalls++;
        const raw = await kreolaFromPriceLimit(() =>
          fetchB2bAvailability(
            { externalMerchantId, externalHotelId, startDate, endDate, roomCandidates },
            30_000,
          ),
        );
        const prices = toPricesResponse({ externalHotelId, startDate, endDate }, hotel.hotelMarkets ?? [], raw);
        const markets = cheapestPerMarket(prices, roomCandidateIds, nights);
        const result: HotelFromPrice = {
          externalHotelId,
          status: markets.length ? 'available' : 'unavailable',
          markets,
        };
        fromPriceCache.set(key, result);
        return result;
      } catch (error: any) {
        // One hotel failing does not fail the list; errors are not cached
        console.error('B2B From Price Error:', externalHotelId, error.response?.data || error.message);
        return { externalHotelId, status: 'error', markets: [] };
      }
    }),
  );

  // Timing, to judge whether one call per hotel is fast enough (see option C in docs/b2b-api.md)
  console.log('B2B from prices', {
    hotels: hotels.length,
    kreolaCalls,
    fromCache: hotels.length - kreolaCalls,
    ms: Date.now() - started,
  });
  return toFromPricesResponse({ startDate, endDate, nights }, results);
});

// The partner's own pricelists (transfers, excursions...). A B2B account's merchant is the TOPS
// tour operator (externalMerchantId = partner id), whose pricelists are listed in tourOperatorIds.
export const b2bGetPricelistProxy = onCall(b2bOpts, async (request) => {
  const { externalMerchantId } = await getB2bBinding(request);
  await enforceRateLimit(request.auth!.uid, 'pricelist', B2B_PRICELIST_LIMITS);

  try {
    const db = admin.firestore();
    const tourOperator = await db.collection('partners').doc(externalMerchantId).get();
    const to = tourOperator.data();
    if (!to || to.type !== 'TOUR_OPERATOR' || to.isActive === false || !isVisibleDoc(to)) {
      throw new HttpsError('permission-denied', 'No pricelist for this partner.');
    }

    const snap = await db
      .collection('pricelists')
      .where('tourOperatorIds', 'array-contains', externalMerchantId)
      .get();
    // Same company as the tour operator
    const pricelists = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }) as any)
      .filter((p) => p.companyId === to.companyId);

    const productIds = [
      ...new Set(
        pricelists.flatMap((p) =>
          (p.periods ?? []).flatMap((per: any) =>
            (per.pricelistProducts ?? []).map((pp: any) => pp.baseProductId as string),
          ),
        ),
      ),
    ].filter(Boolean);
    const products = new Map<string, any>();
    if (productIds.length) {
      const docs = await db.getAll(...productIds.map((id) => db.collection('products').doc(id)));
      docs.forEach((d) => {
        if (d.exists && d.get('companyId') === to.companyId) products.set(d.id, d.data());
      });
    }

    return toPricelistResponse(externalMerchantId, pricelists, products, mauritiusDate(new Date())!);
  } catch (error: any) {
    if (error instanceof HttpsError) throw error;
    console.error('B2B Pricelist Error:', error.message);
    throw new HttpsError('internal', 'Could not load the pricelist.');
  }
});

// --- Partner lists for outside systems (Kreola hotel API sync) ---------------------
// GET https://<region>-<project>.cloudfunctions.net/partnerHotels?company=<id>&key=<key>
// GET https://<region>-<project>.cloudfunctions.net/partnerTourOperators?company=<id>&key=<key>
// The key is companies/{companyId}/private/partnerApi { key } (see partner-api.ts).
function partnerListEndpoint(
  list: (
    db: admin.firestore.Firestore,
    companyId: string,
    company: admin.firestore.DocumentData,
  ) => Promise<unknown[]>,
) {
  return onRequest({ cors: false, memory: '256MiB' }, async (req, res) => {
    if (req.method !== 'GET') {
      res.status(405).json({ message: 'Only GET is allowed' });
      return;
    }
    try {
      const db = admin.firestore();
      const companyId = String(req.query.company ?? '');
      const company = await checkAccess(db, companyId, req.query.key);
      res.set('Cache-Control', 'no-store');
      res.status(200).json({ message: 'Success!', data: await list(db, companyId, company) });
    } catch (error: any) {
      if (error instanceof PartnerApiError) {
        res.status(error.status).json({ message: error.message });
        return;
      }
      console.error('Partner list error:', error);
      res.status(500).json({ message: 'Something went wrong' });
    }
  });
}

export const partnerHotels = partnerListEndpoint((db, companyId) => listHotels(db, companyId));
export const partnerTourOperators = partnerListEndpoint((db, companyId, company) =>
  listTourOperators(db, companyId, company),
);
