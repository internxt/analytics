import { getAnalyticsConfig, reportError } from '../config';
import { AnalyticsStorageKey } from '../storage/keys';
import localStorageService from '../storage/storage';
import type { ActivePostbackPartner, PostbackPartner, PostbackValue } from '../types';
import { getCookie } from '../utils/cookies';

const PARTNER_COOKIE = 'postbackPartner';
const CLICK_ID_COOKIE = 'postbackClickId';
const SUB_ID_COOKIE = 'postbackSubId';

function partnerCookie(cookieName: string, utmSource: string): string {
  return `${cookieName}_${utmSource.toLowerCase()}`;
}

function findPartnerByUtmSource(utmSource: string | null | undefined): ActivePostbackPartner | undefined {
  if (!utmSource) {
    return undefined;
  }

  const partners = Object.entries(getAnalyticsConfig().postbackPartners ?? {});
  const match = partners.find(([source]) => source.toLowerCase() === utmSource.toLowerCase());
  if (!match) {
    return undefined;
  }

  const [partnerUtmSource, settings] = match;
  return { utmSource: partnerUtmSource, ...settings };
}

function findPartnerByCoupon(couponCode: string | null): ActivePostbackPartner | undefined {
  if (!couponCode) {
    return undefined;
  }

  const partners = Object.entries(getAnalyticsConfig().postbackPartners ?? {});
  const match = partners.find(
    ([source, settings]) => isPartnerCoupon(settings, couponCode) && getCookie(partnerCookie(PARTNER_COOKIE, source)),
  );
  if (!match) {
    return undefined;
  }

  const [partnerUtmSource, settings] = match;
  return { utmSource: partnerUtmSource, ...settings };
}

function getCpaAmount(partner: PostbackPartner, priceId: string | null): number {
  return partner.cpaAmountByPriceId[priceId ?? ''] ?? 0;
}

function setPostbackCookie(cookieName: string, value: string): void {
  const expiration = new Date();
  expiration.setDate(expiration.getDate() + 30);

  document.cookie = `${cookieName}=${encodeURIComponent(value)};expires=${expiration.toUTCString()};Path=/;Secure`;
}

function clearPostbackCookies(): void {
  for (const utmSource of Object.keys(getAnalyticsConfig().postbackPartners ?? {})) {
    for (const cookieName of [PARTNER_COOKIE, CLICK_ID_COOKIE, SUB_ID_COOKIE]) {
      document.cookie = `${partnerCookie(cookieName, utmSource)}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;Path=/;Secure`;
    }
  }
}

function getPostbackCookie(cookieName: string): string | undefined {
  const value = getCookie(cookieName);
  return value ? decodeURIComponent(value) : undefined;
}

function isPartnerCoupon(partner: PostbackPartner, couponCode: string | null): boolean {
  return couponCode?.toLowerCase() === partner.couponCode.toLowerCase();
}

export function getPostbackClickId(): string | undefined {
  const partner = findPartnerByCoupon(localStorageService.get(AnalyticsStorageKey.CouponCode));
  return partner && getPostbackCookie(partnerCookie(CLICK_ID_COOKIE, partner.utmSource));
}

export function getPostbackSubId(): string | undefined {
  const partner = findPartnerByCoupon(localStorageService.get(AnalyticsStorageKey.CouponCode));
  return partner && getPostbackCookie(partnerCookie(SUB_ID_COOKIE, partner.utmSource));
}

const POSTBACK_VALUES: Record<PostbackValue, (partner: PostbackPartner) => string | undefined> = {
  affiliateClickId: () => getPostbackClickId(),
  subId: () => getPostbackSubId(),
  cpaAmount: (partner) => String(getCpaAmount(partner, localStorageService.get(AnalyticsStorageKey.PriceId))),
};

function resolvePostbackParams(partner: ActivePostbackPartner): Record<string, string> | undefined {
  const params: Record<string, string> = {};

  for (const [param, value] of Object.entries(partner.params)) {
    const resolvedValue = POSTBACK_VALUES[value](partner);

    if (!resolvedValue) {
      console.warn(`[Partner Postback] No ${param} to report to ${partner.utmSource}, skipping postback`);
      return undefined;
    }

    params[param] = resolvedValue;
  }

  return params;
}

export function capturePostbackPartner(
  utmSource: string | null,
  affiliateClickId: string | null,
  subId: string | null,
): void {
  const partner = findPartnerByUtmSource(utmSource);

  if (!partner) {
    return;
  }

  setPostbackCookie(partnerCookie(PARTNER_COOKIE, partner.utmSource), partner.utmSource);

  if (affiliateClickId) {
    setPostbackCookie(partnerCookie(CLICK_ID_COOKIE, partner.utmSource), affiliateClickId);
  }

  if (subId) {
    setPostbackCookie(partnerCookie(SUB_ID_COOKIE, partner.utmSource), subId);
  }
}

export async function sendPurchasePostback(): Promise<void> {
  try {
    const partner = findPartnerByCoupon(localStorageService.get(AnalyticsStorageKey.CouponCode));
    if (!partner) {
      return;
    }

    if (localStorageService.get(AnalyticsStorageKey.IsFirstPurchase) !== 'true') {
      return;
    }

    if (!partner.postbackUrl) {
      console.warn(`[Partner Postback] No postback url configured for ${partner.utmSource}, skipping postback`);
      return;
    }

    const params = resolvePostbackParams(partner);
    if (!params) {
      return;
    }

    const postbackUrl = new URL(partner.postbackUrl);
    for (const [param, value] of Object.entries(params)) {
      postbackUrl.searchParams.set(param, value);
    }

    await fetch(postbackUrl.toString(), { method: 'GET', mode: 'no-cors', keepalive: true });
  } catch (error) {
    reportError(error);
  } finally {
    clearPostbackCookies();
  }
}
