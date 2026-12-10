// Local (Ethiopia only) or Global marketplace — shared rules for pages and tests.

export type MarketMode = "local" | "global";

export type MarketInfo = {
  mode: MarketMode;
  openCountries: string[];
  /** Gateways switched on in LIVE mode in the database. */
  liveGateways: string[];
  /** Birr per 1 unit of a currency, e.g. { USD: 155.5 }. */
  rates: Record<string, number>;
};

export const DEFAULT_MARKET: MarketInfo = { mode: "local", openCountries: ["ET"], liveGateways: [], rates: {} };

/** What one visitor sees (sent to every page by the root loader). */
export type Market = {
  mode: MarketMode;
  country: string;
  /** The country was chosen by the visitor (footer), not detected. */
  chosen: boolean;
  /** Marzeneb works in this country. */
  open: boolean;
  /** Global mode is on but no live gateway is ready. */
  prototype: boolean;
  /** This visitor may add to cart and check out. */
  canBuy: boolean;
  /** Estimate currency for this visitor, if Global and a rate exists. */
  currency: string | null;
  rate: number | null;
  openCountries: string[];
};

export const COUNTRY = /^[A-Z]{2}$/;

/**
 * readyGateways: live gateways that also have their keys set on the server.
 */
export function resolveMarket(info: MarketInfo, country: string, chosen: boolean, readyGateways: string[]): Market {
  const c = COUNTRY.test(country) ? country : "ET";
  const home = c === "ET";
  const live = readyGateways.length > 0;
  const prototype = info.mode === "global" && !live;
  const open = home || (info.mode === "global" && info.openCountries.includes(c));
  // Buyers abroad pay only through a live gateway
  const canBuy = home || (open && live);
  // Estimate in the visitor's currency, else in US dollars, when the admin typed a rate
  let currency: string | null = null;
  let rate: number | null = null;
  if (info.mode === "global" && !home) {
    const own = CURRENCY_BY_COUNTRY[c] ?? "USD";
    if (info.rates[own] > 0) [currency, rate] = [own, info.rates[own]];
    else if (info.rates.USD > 0) [currency, rate] = ["USD", info.rates.USD];
  }
  return {
    mode: info.mode, country: c, chosen, open, prototype, canBuy, currency, rate,
    openCountries: info.openCountries,
  };
}

/** ≈ amount in the visitor's currency, e.g. "≈ $12.40". */
export function approxText(amountMinor: number, market: Pick<Market, "currency" | "rate">, locale = "en") {
  if (!market.currency || !market.rate) return null;
  const value = amountMinor / 100 / market.rate;
  try {
    return `≈ ${new Intl.NumberFormat(locale, { style: "currency", currency: market.currency, maximumFractionDigits: value < 100 ? 2 : 0 }).format(value)}`;
  } catch {
    return `≈ ${value.toFixed(2)} ${market.currency}`;
  }
}

export function countryName(code: string, locale = "en") {
  try {
    return new Intl.DisplayNames([locale], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** "🇰🇪" from "KE". */
export function flag(code: string) {
  return COUNTRY.test(code) ? String.fromCodePoint(...[...code].map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65)) : "🏳️";
}

// Main currency of each country (others fall back to US dollars)
export const CURRENCY_BY_COUNTRY: Record<string, string> = {
  ET: "ETB", US: "USD", CA: "CAD", GB: "GBP", IE: "EUR", DE: "EUR", FR: "EUR", IT: "EUR", ES: "EUR", NL: "EUR", BE: "EUR", AT: "EUR",
  PT: "EUR", FI: "EUR", GR: "EUR", LU: "EUR", SK: "EUR", SI: "EUR", EE: "EUR", LV: "EUR", LT: "EUR", MT: "EUR", CY: "EUR", HR: "EUR",
  SE: "SEK", NO: "NOK", DK: "DKK", CH: "CHF", PL: "PLN", CZ: "CZK", HU: "HUF", RO: "RON", BG: "BGN", TR: "TRY", RU: "RUB", UA: "UAH",
  IL: "ILS", SA: "SAR", AE: "AED", QA: "QAR", KW: "KWD", BH: "BHD", OM: "OMR", JO: "JOD", LB: "LBP", EG: "EGP", SD: "SDG", SS: "SSP",
  KE: "KES", UG: "UGX", TZ: "TZS", RW: "RWF", BI: "BIF", DJ: "DJF", SO: "SOS", ER: "ERN", NG: "NGN", GH: "GHS", ZA: "ZAR", MA: "MAD",
  DZ: "DZD", TN: "TND", LY: "LYD", CM: "XAF", SN: "XOF", CI: "XOF", ZM: "ZMW", ZW: "USD", MW: "MWK", MZ: "MZN", AO: "AOA", BW: "BWP",
  NA: "NAD", CN: "CNY", JP: "JPY", KR: "KRW", IN: "INR", PK: "PKR", BD: "BDT", LK: "LKR", NP: "NPR", ID: "IDR", MY: "MYR", SG: "SGD",
  TH: "THB", VN: "VND", PH: "PHP", HK: "HKD", TW: "TWD", AU: "AUD", NZ: "NZD", BR: "BRL", MX: "MXN", AR: "ARS", CL: "CLP", CO: "COP",
  PE: "PEN", YE: "YER", IQ: "IQD", IR: "IRR",
};

/** Countries for the footer picker and the admin list (ISO 3166 codes). */
export const ALL_COUNTRIES = (
  "AF AL DZ AD AO AG AR AM AU AT AZ BS BH BD BB BY BE BZ BJ BT BO BA BW BR BN BG BF BI CV KH CM CA CF TD CL CN CO KM CG CD CR CI HR CU CY CZ " +
  "DK DJ DM DO EC EG SV GQ ER EE SZ ET FJ FI FR GA GM GE DE GH GR GD GT GN GW GY HT HN HK HU IS IN ID IR IQ IE IL IT JM JP JO KZ KE KI KW KG " +
  "LA LV LB LS LR LY LI LT LU MO MG MW MY MV ML MT MH MR MU MX FM MD MC MN ME MA MZ MM NA NR NP NL NZ NI NE NG KP MK NO OM PK PW PS PA PG PY " +
  "PE PH PL PT PR QA RO RU RW KN LC VC WS SM ST SA SN RS SC SL SG SK SI SB SO ZA KR SS ES LK SD SR SE CH SY TW TJ TZ TH TL TG TO TT TN TR TM " +
  "TV UG UA AE GB US UY UZ VU VA VE VN YE ZM ZW"
).split(" ");
