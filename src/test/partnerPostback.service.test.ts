import { beforeEach, describe, expect, it, vi } from 'vitest';
import { configureAnalytics, type PostbackPartnersConfig } from '../config';
import {
  capturePostbackPartner,
  getPostbackClickId,
  getPostbackSubId,
  sendPurchasePostback,
} from '../services/partnerPostback.service';
import { AnalyticsStorageKey } from '../storage/keys';
import localStorageService from '../storage/storage';
import type { PostbackPartner } from '../types';

const mocks = vi.hoisted(() => ({
  getCookie: vi.fn(),
}));

vi.mock('../utils/cookies', () => ({ getCookie: mocks.getCookie, setImpactCookies: vi.fn() }));

vi.mock('../storage/storage', () => ({
  default: {
    get: vi.fn(),
    set: vi.fn(),
    removeItem: vi.fn(),
  },
}));

const PARTNER_UTM_SOURCE = 'S42MF2';
const PARTNER_COUPON = 'TFA';
const PARTNER_NETWORK_ID = '1134';
const PARTNER_POSTBACK_URL = `https://partner-postback.test/?nid=${PARTNER_NETWORK_ID}`;
const AFFILIATE_CLICK_ID = 'click_123';
const SUB_ID = 'sub_123';
const EXPIRED_COOKIE_DATE = 'expires=Thu, 01 Jan 1970 00:00:00 GMT';
const POSTBACK_COOKIES = ['postbackPartner', 'postbackClickId', 'postbackSubId'];
const OTHER_PARTNER_UTM_SOURCE = 'OTHERAFF';
const OTHER_PARTNER_COUPON = 'AFFIOFFER';
const OTHER_PARTNER_POSTBACK_URL = 'https://other-postback.test/track';
const OTHER_AFFILIATE_CLICK_ID = 'click_other';

const partnerCookie = (cookieName: string, utmSource = PARTNER_UTM_SOURCE) => `${cookieName}_${utmSource.toLowerCase()}`;
const AGREED_CPA_BY_PLAN = [
  { priceId: 'price_yearly_1', agreedCpa: '180' },
  { priceId: 'price_yearly_2', agreedCpa: '180' },
  { priceId: 'price_monthly_1', agreedCpa: '80' },
  { priceId: 'price_monthly_2', agreedCpa: '19' },
];

const [{ priceId: ANY_CAMPAIGN_PLAN, agreedCpa: ANY_CAMPAIGN_PLAN_CPA }] = AGREED_CPA_BY_PLAN;

const PARTNER: PostbackPartner = {
  couponCode: PARTNER_COUPON,
  postbackUrl: PARTNER_POSTBACK_URL,
  cpaAmountByPriceId: Object.fromEntries(
    AGREED_CPA_BY_PLAN.map(({ priceId, agreedCpa }) => [priceId, Number(agreedCpa)]),
  ),
  params: { transaction_id: 'affiliateClickId', amount: 'cpaAmount' },
};

const PARTNER_ASKING_FOR_SUB_ID: PostbackPartner = {
  ...PARTNER,
  params: { transaction_id: 'affiliateClickId', subid: 'subId', amount: 'cpaAmount' },
};

const OTHER_PARTNER: PostbackPartner = {
  couponCode: OTHER_PARTNER_COUPON,
  postbackUrl: OTHER_PARTNER_POSTBACK_URL,
  cpaAmountByPriceId: { [ANY_CAMPAIGN_PLAN]: 50 },
  params: { click: 'affiliateClickId', payout: 'cpaAmount' },
};

const PARTNER_LANDING = {
  [partnerCookie('postbackPartner')]: PARTNER_UTM_SOURCE,
  [partnerCookie('postbackClickId')]: AFFILIATE_CLICK_ID,
  [partnerCookie('postbackSubId')]: SUB_ID,
};

const OTHER_PARTNER_LANDING = {
  [partnerCookie('postbackPartner', OTHER_PARTNER_UTM_SOURCE)]: OTHER_PARTNER_UTM_SOURCE,
  [partnerCookie('postbackClickId', OTHER_PARTNER_UTM_SOURCE)]: OTHER_AFFILIATE_CLICK_ID,
};

const onErrorMock = vi.fn();

type StoredPaymentData = Partial<Record<string, string>>;

const configureWithPartners = (postbackPartners: PostbackPartnersConfig | undefined) =>
  configureAnalytics({
    isProduction: true,
    impactApiUrl: '',
    websiteUrl: '',
    recaptchaV3Key: '',
    onError: onErrorMock,
    postbackPartners,
  });

const givenStoredPaymentData = (data: StoredPaymentData) => {
  vi.mocked(localStorageService.get).mockImplementation((key) => data[key] ?? null);
};

const givenCookies = (cookies: Partial<Record<string, string>>) => {
  mocks.getCookie.mockImplementation((name: string) => cookies[name]);
};

const getPostbackUrl = (fetchMock: ReturnType<typeof vi.fn>) => new URL(fetchMock.mock.calls[0][0] as string);

describe('Partner postback service', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let consoleWarnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    configureWithPartners({ [PARTNER_UTM_SOURCE]: PARTNER });
    fetchMock = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('fetch', fetchMock);
    consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  describe('capturePostbackPartner', () => {
    let cookieSetter: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      cookieSetter = vi.spyOn(document, 'cookie', 'set');
    });

    const getWrittenCookies = (): string[] => cookieSetter.mock.calls.map((call) => call[0] as string);

    const getWrittenCookie = (cookieName: string): string => {
      const cookie = getWrittenCookies().find(
        (value) => value.startsWith(`${cookieName}=`) && !value.includes(EXPIRED_COOKIE_DATE),
      );

      if (!cookie) {
        throw new Error(`The ${cookieName} cookie should have been written`);
      }

      return cookie;
    };

    it('When the user comes from a collaborator with its own postback, then the collaborator and the values of its link are remembered for the purchase', () => {
      capturePostbackPartner(PARTNER_UTM_SOURCE, AFFILIATE_CLICK_ID, SUB_ID);

      expect(getWrittenCookie(partnerCookie('postbackPartner'))).toContain(`postbackPartner_s42mf2=${PARTNER_UTM_SOURCE}`);
      expect(getWrittenCookie(partnerCookie('postbackClickId'))).toContain(`postbackClickId_s42mf2=${AFFILIATE_CLICK_ID}`);
      expect(getWrittenCookie(partnerCookie('postbackSubId'))).toContain(`postbackSubId_s42mf2=${SUB_ID}`);
    });

    it('When the source is written in a different case, then the collaborator is still recognized', () => {
      capturePostbackPartner(PARTNER_UTM_SOURCE.toLowerCase(), AFFILIATE_CLICK_ID, SUB_ID);

      expect(getWrittenCookie(partnerCookie('postbackPartner'))).toContain(`postbackPartner_s42mf2=${PARTNER_UTM_SOURCE}`);
    });

    it('When a value carries characters that would break the cookie, then it is stored encoded', () => {
      capturePostbackPartner(PARTNER_UTM_SOURCE, 'a=b;c d', 'x;y');

      expect(getWrittenCookie(partnerCookie('postbackClickId'))).toContain('postbackClickId_s42mf2=a%3Db%3Bc%20d');
      expect(getWrittenCookie(partnerCookie('postbackSubId'))).toContain('postbackSubId_s42mf2=x%3By');
    });

    it('When the link carries only the click id, then only the collaborator and that click are remembered', () => {
      capturePostbackPartner(PARTNER_UTM_SOURCE, AFFILIATE_CLICK_ID, null);

      expect(getWrittenCookie(partnerCookie('postbackPartner'))).toContain(`postbackPartner_s42mf2=${PARTNER_UTM_SOURCE}`);
      expect(getWrittenCookie(partnerCookie('postbackClickId'))).toContain(`postbackClickId_s42mf2=${AFFILIATE_CLICK_ID}`);
      expect(() => getWrittenCookie(partnerCookie('postbackSubId'))).toThrow();
    });

    it('When the user comes from a second collaborator, then only its own cookies are written and the ones of the first are left untouched', () => {
      configureWithPartners({ [PARTNER_UTM_SOURCE]: PARTNER, [OTHER_PARTNER_UTM_SOURCE]: OTHER_PARTNER });
      givenCookies(PARTNER_LANDING);

      capturePostbackPartner(OTHER_PARTNER_UTM_SOURCE, OTHER_AFFILIATE_CLICK_ID, null);

      expect(getWrittenCookies()).toHaveLength(2);
      expect(getWrittenCookie(partnerCookie('postbackClickId', OTHER_PARTNER_UTM_SOURCE))).toContain(
        `postbackClickId_otheraff=${OTHER_AFFILIATE_CLICK_ID}`,
      );
      expect(getWrittenCookies().some((cookie) => cookie.includes('_s42mf2='))).toBe(false);
    });

    it('When the collaborator is remembered, then the cookies stay on this host, over HTTPS, for 30 days', () => {
      const before = new Date();
      capturePostbackPartner(PARTNER_UTM_SOURCE, AFFILIATE_CLICK_ID, SUB_ID);

      for (const cookieName of POSTBACK_COOKIES) {
        const cookie = getWrittenCookie(partnerCookie(cookieName));
        expect(cookie).toContain('Path=/');
        expect(cookie).toContain('Secure');
        expect(cookie).not.toContain('domain=');

        const expires = cookie.match(/expires=([^;]+)/)?.[1] ?? '';
        const daysDiff = (new Date(expires).getTime() - before.getTime()) / (1000 * 60 * 60 * 24);
        expect(daysDiff).toBeGreaterThan(29);
        expect(daysDiff).toBeLessThan(31);
      }
    });

    it('When the user comes from another source, then nothing is touched', () => {
      capturePostbackPartner('Impact', AFFILIATE_CLICK_ID, SUB_ID);

      expect(cookieSetter).not.toHaveBeenCalled();
    });

    it('When the link carries no source, then nothing is touched', () => {
      capturePostbackPartner(null, AFFILIATE_CLICK_ID, SUB_ID);

      expect(cookieSetter).not.toHaveBeenCalled();
    });

    it('When no collaborator with its own postback is configured, then nothing is touched', () => {
      configureWithPartners(undefined);

      capturePostbackPartner(PARTNER_UTM_SOURCE, AFFILIATE_CLICK_ID, SUB_ID);

      expect(cookieSetter).not.toHaveBeenCalled();
    });
  });

  describe('getPostbackClickId and getPostbackSubId', () => {
    it('When the values of the link were remembered, then they are read back as they came in the link', () => {
      givenCookies({
        [partnerCookie('postbackPartner')]: PARTNER_UTM_SOURCE,
        [partnerCookie('postbackClickId')]: 'a%3Db%3Bc%20d',
        [partnerCookie('postbackSubId')]: 'x%3By',
      });
      givenStoredPaymentData({ [AnalyticsStorageKey.CouponCode]: PARTNER_COUPON });

      expect(getPostbackClickId()).toBe('a=b;c d');
      expect(getPostbackSubId()).toBe('x;y');
    });

    it('When two collaborators were visited, then the coupon used decides whose values are read', () => {
      configureWithPartners({ [PARTNER_UTM_SOURCE]: PARTNER, [OTHER_PARTNER_UTM_SOURCE]: OTHER_PARTNER });
      givenCookies({ ...PARTNER_LANDING, ...OTHER_PARTNER_LANDING });
      givenStoredPaymentData({ [AnalyticsStorageKey.CouponCode]: OTHER_PARTNER_COUPON });

      expect(getPostbackClickId()).toBe(OTHER_AFFILIATE_CLICK_ID);
      expect(getPostbackSubId()).toBeUndefined();
    });

    it('When nothing was remembered, then there are no values', () => {
      givenCookies({});
      givenStoredPaymentData({ [AnalyticsStorageKey.CouponCode]: PARTNER_COUPON });

      expect(getPostbackClickId()).toBeUndefined();
      expect(getPostbackSubId()).toBeUndefined();
    });
  });

  describe('sendPurchasePostback', () => {
    let cookieSetter: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      cookieSetter = vi.spyOn(document, 'cookie', 'set');
    });

    const getWrittenCookies = (): string[] => cookieSetter.mock.calls.map((call) => call[0] as string);

    const expectPostbackCookiesCleared = () => {
      const writtenCookies = getWrittenCookies();
      for (const cookieName of POSTBACK_COOKIES) {
        const cookie = writtenCookies.find((value) => value.startsWith(`${partnerCookie(cookieName)}=;`));
        expect(cookie).toBeDefined();
        expect(cookie).toContain(EXPIRED_COOKIE_DATE);
        expect(cookie).toContain('Path=/');
      }
    };

    const sendPostbackForStoredPaymentData = async (
      data: StoredPaymentData,
      cookies: Partial<Record<string, string>> = {
        [partnerCookie('postbackClickId')]: AFFILIATE_CLICK_ID,
        [partnerCookie('postbackSubId')]: SUB_ID,
      },
    ) => {
      givenCookies({ [partnerCookie('postbackPartner')]: PARTNER_UTM_SOURCE, ...cookies });
      givenStoredPaymentData({
        [AnalyticsStorageKey.IsFirstPurchase]: 'true',
        [AnalyticsStorageKey.CouponCode]: PARTNER_COUPON,
        ...data,
      });

      await sendPurchasePostback();
    };

    it('When a purchase comes from the collaborator, then it is reported to the configured endpoint, keeping its own parameters, with the click of its link as transaction id and the agreed amount', async () => {
      await sendPostbackForStoredPaymentData({ [AnalyticsStorageKey.PriceId]: ANY_CAMPAIGN_PLAN });

      expect(fetchMock).toHaveBeenCalledOnce();

      const url = getPostbackUrl(fetchMock);
      expect(url.origin + url.pathname).toBe('https://partner-postback.test/');
      expect(Object.fromEntries(url.searchParams)).toEqual({
        nid: PARTNER_NETWORK_ID,
        transaction_id: AFFILIATE_CLICK_ID,
        amount: ANY_CAMPAIGN_PLAN_CPA,
      });
      expect(fetchMock.mock.calls[0][1]).toEqual({ method: 'GET', mode: 'no-cors', keepalive: true });
    });

    it.each(AGREED_CPA_BY_PLAN)(
      'When the plan $priceId of the campaign is bought, then its agreed amount of $agreedCpa is reported instead of what was paid',
      async ({ priceId, agreedCpa }) => {
        await sendPostbackForStoredPaymentData({
          [AnalyticsStorageKey.PriceId]: priceId,
          [AnalyticsStorageKey.AmountPaid]: '299',
        });

        expect(getPostbackUrl(fetchMock).searchParams.get('amount')).toBe(agreedCpa);
      },
    );

    it('When a plan outside the campaign is bought, then the purchase is reported with no amount to pay', async () => {
      await sendPostbackForStoredPaymentData({ [AnalyticsStorageKey.PriceId]: 'price_other' });

      expect(getPostbackUrl(fetchMock).searchParams.get('amount')).toBe('0');
    });

    it('When the plan bought is unknown, then the purchase is reported with no amount to pay', async () => {
      await sendPostbackForStoredPaymentData({});

      expect(getPostbackUrl(fetchMock).searchParams.get('amount')).toBe('0');
    });

    it('When the remembered click id was encoded, then it is reported as it came in the link', async () => {
      await sendPostbackForStoredPaymentData({}, { [partnerCookie('postbackClickId')]: 'a%3Db%3Bc%20d' });

      expect(getPostbackUrl(fetchMock).searchParams.get('transaction_id')).toBe('a=b;c d');
    });

    it('When the link carried a sub id the collaborator does not ask for, then it is not sent to the collaborator', async () => {
      await sendPostbackForStoredPaymentData({ [AnalyticsStorageKey.PriceId]: ANY_CAMPAIGN_PLAN });

      expect(Object.fromEntries(getPostbackUrl(fetchMock).searchParams)).toEqual({
        nid: PARTNER_NETWORK_ID,
        transaction_id: AFFILIATE_CLICK_ID,
        amount: ANY_CAMPAIGN_PLAN_CPA,
      });
    });

    it('When the collaborator asks for the sub id of its link, then it is reported too', async () => {
      configureWithPartners({ [PARTNER_UTM_SOURCE]: PARTNER_ASKING_FOR_SUB_ID });

      await sendPostbackForStoredPaymentData({ [AnalyticsStorageKey.PriceId]: ANY_CAMPAIGN_PLAN });

      expect(Object.fromEntries(getPostbackUrl(fetchMock).searchParams)).toEqual({
        nid: PARTNER_NETWORK_ID,
        transaction_id: AFFILIATE_CLICK_ID,
        subid: SUB_ID,
        amount: ANY_CAMPAIGN_PLAN_CPA,
      });
    });

    it('When there is no click to attribute the purchase to, then no postback is sent and the attribution is forgotten', async () => {
      await sendPostbackForStoredPaymentData({ [AnalyticsStorageKey.PriceId]: ANY_CAMPAIGN_PLAN }, {});

      expect(fetchMock).not.toHaveBeenCalled();
      expect(consoleWarnSpy).toHaveBeenCalledOnce();
      expectPostbackCookiesCleared();
    });

    it('When a value the collaborator asks for did not come in its link, then no postback is sent', async () => {
      configureWithPartners({ [PARTNER_UTM_SOURCE]: PARTNER_ASKING_FOR_SUB_ID });

      await sendPostbackForStoredPaymentData(
        { [AnalyticsStorageKey.PriceId]: ANY_CAMPAIGN_PLAN },
        { [partnerCookie('postbackClickId')]: AFFILIATE_CLICK_ID },
      );

      expect(fetchMock).not.toHaveBeenCalled();
      expect(consoleWarnSpy).toHaveBeenCalledOnce();
      expectPostbackCookiesCleared();
    });

    it('When the collaborator names its parameters differently, then the same values are sent under those names', async () => {
      configureWithPartners({
        [PARTNER_UTM_SOURCE]: { ...PARTNER, params: { click: 'affiliateClickId', payout: 'cpaAmount' } },
      });

      await sendPostbackForStoredPaymentData({ [AnalyticsStorageKey.PriceId]: ANY_CAMPAIGN_PLAN });

      expect(Object.fromEntries(getPostbackUrl(fetchMock).searchParams)).toEqual({
        nid: PARTNER_NETWORK_ID,
        click: AFFILIATE_CLICK_ID,
        payout: ANY_CAMPAIGN_PLAN_CPA,
      });
    });

    it('When the collaborator does not ask for a value, then it is not sent even if the link carried it', async () => {
      configureWithPartners({ [PARTNER_UTM_SOURCE]: { ...PARTNER, params: { amount: 'cpaAmount' } } });

      await sendPostbackForStoredPaymentData({ [AnalyticsStorageKey.PriceId]: ANY_CAMPAIGN_PLAN });

      expect(Object.fromEntries(getPostbackUrl(fetchMock).searchParams)).toEqual({
        nid: PARTNER_NETWORK_ID,
        amount: ANY_CAMPAIGN_PLAN_CPA,
      });
    });

    it('When the purchase does not come from a collaborator with its own postback, then nothing is sent', async () => {
      givenCookies({ [partnerCookie('postbackClickId')]: AFFILIATE_CLICK_ID });
      givenStoredPaymentData({ [AnalyticsStorageKey.IsFirstPurchase]: 'true' });

      await sendPurchasePostback();

      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('When the purchase is not the first one, then it is not reported', async () => {
      await sendPostbackForStoredPaymentData({ [AnalyticsStorageKey.IsFirstPurchase]: 'false' });

      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('When the purchase was paid with the coupon of another affiliate, then it is not reported to the collaborator', async () => {
      await sendPostbackForStoredPaymentData({
        [AnalyticsStorageKey.CouponCode]: 'AFFIOFFER',
        [AnalyticsStorageKey.PriceId]: ANY_CAMPAIGN_PLAN,
      });

      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('When the purchase was paid without any coupon, then it is not reported to the collaborator', async () => {
      await sendPostbackForStoredPaymentData({
        [AnalyticsStorageKey.CouponCode]: undefined,
        [AnalyticsStorageKey.PriceId]: ANY_CAMPAIGN_PLAN,
      });

      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('When the collaborator coupon is written in a different case, then the purchase is still reported', async () => {
      await sendPostbackForStoredPaymentData({
        [AnalyticsStorageKey.CouponCode]: PARTNER_COUPON.toLowerCase(),
        [AnalyticsStorageKey.PriceId]: ANY_CAMPAIGN_PLAN,
      });

      expect(fetchMock).toHaveBeenCalledOnce();
    });

    it('When the collaborator is configured with its source in a different case, then its purchases are still reported', async () => {
      configureWithPartners({ [PARTNER_UTM_SOURCE.toLowerCase()]: PARTNER });

      await sendPostbackForStoredPaymentData({ [AnalyticsStorageKey.PriceId]: ANY_CAMPAIGN_PLAN });

      expect(fetchMock).toHaveBeenCalledOnce();
    });

    it('When the user has the checkouts of two collaborators open and pays in the one of the first with its coupon, then the first is reported with its own click even though the second landed last', async () => {
      configureWithPartners({ [PARTNER_UTM_SOURCE]: PARTNER, [OTHER_PARTNER_UTM_SOURCE]: OTHER_PARTNER });

      await sendPostbackForStoredPaymentData(
        { [AnalyticsStorageKey.PriceId]: ANY_CAMPAIGN_PLAN },
        { ...PARTNER_LANDING, ...OTHER_PARTNER_LANDING },
      );

      expect(fetchMock).toHaveBeenCalledOnce();
      const url = getPostbackUrl(fetchMock);
      expect(url.origin + url.pathname).toBe('https://partner-postback.test/');
      expect(url.searchParams.get('transaction_id')).toBe(AFFILIATE_CLICK_ID);
    });

    it('When the user has the checkouts of two collaborators open and pays in the one of the second with its coupon, then the second is reported with its own click and its own amount', async () => {
      configureWithPartners({ [PARTNER_UTM_SOURCE]: PARTNER, [OTHER_PARTNER_UTM_SOURCE]: OTHER_PARTNER });

      await sendPostbackForStoredPaymentData(
        { [AnalyticsStorageKey.CouponCode]: OTHER_PARTNER_COUPON, [AnalyticsStorageKey.PriceId]: ANY_CAMPAIGN_PLAN },
        OTHER_PARTNER_LANDING,
      );

      expect(fetchMock).toHaveBeenCalledOnce();
      const url = getPostbackUrl(fetchMock);
      expect(url.origin + url.pathname).toBe(OTHER_PARTNER_POSTBACK_URL);
      expect(Object.fromEntries(url.searchParams)).toEqual({ click: OTHER_AFFILIATE_CLICK_ID, payout: '50' });
    });

    it('When the second collaborator link carried no click id, then the click of the first is not reported to the second and nothing is sent', async () => {
      configureWithPartners({ [PARTNER_UTM_SOURCE]: PARTNER, [OTHER_PARTNER_UTM_SOURCE]: OTHER_PARTNER });

      await sendPostbackForStoredPaymentData(
        { [AnalyticsStorageKey.CouponCode]: OTHER_PARTNER_COUPON, [AnalyticsStorageKey.PriceId]: ANY_CAMPAIGN_PLAN },
        { [partnerCookie('postbackPartner', OTHER_PARTNER_UTM_SOURCE)]: OTHER_PARTNER_UTM_SOURCE },
      );

      expect(fetchMock).not.toHaveBeenCalled();
      expect(consoleWarnSpy).toHaveBeenCalledOnce();
    });

    it('When a purchase is reported, then the cookies of every collaborator are forgotten', async () => {
      configureWithPartners({ [PARTNER_UTM_SOURCE]: PARTNER, [OTHER_PARTNER_UTM_SOURCE]: OTHER_PARTNER });

      await sendPostbackForStoredPaymentData(
        { [AnalyticsStorageKey.PriceId]: ANY_CAMPAIGN_PLAN },
        { ...PARTNER_LANDING, ...OTHER_PARTNER_LANDING },
      );

      expectPostbackCookiesCleared();
      for (const cookieName of POSTBACK_COOKIES) {
        expect(getWrittenCookies()).toContainEqual(
          expect.stringContaining(`${partnerCookie(cookieName, OTHER_PARTNER_UTM_SOURCE)}=;${EXPIRED_COOKIE_DATE}`),
        );
      }
    });

    it('When the collaborator has no postback endpoint configured, then nothing is sent and the attribution is forgotten', async () => {
      configureWithPartners({ [PARTNER_UTM_SOURCE]: { ...PARTNER, postbackUrl: '' } });

      await sendPostbackForStoredPaymentData({ [AnalyticsStorageKey.PriceId]: ANY_CAMPAIGN_PLAN });

      expect(fetchMock).not.toHaveBeenCalled();
      expect(consoleWarnSpy).toHaveBeenCalledOnce();
      expectPostbackCookiesCleared();
    });

    it('When the collaborator endpoint fails, then the error is reported and does not break the purchase tracking', async () => {
      fetchMock.mockRejectedValue(new Error('Network error'));

      await expect(sendPostbackForStoredPaymentData({})).resolves.toBeUndefined();
      expect(onErrorMock).toHaveBeenCalledExactlyOnceWith(expect.any(Error));
    });

    it('When a purchase is reported, then the collaborator attribution is forgotten so it cannot be reported again', async () => {
      await sendPostbackForStoredPaymentData({ [AnalyticsStorageKey.PriceId]: ANY_CAMPAIGN_PLAN });

      expect(fetchMock).toHaveBeenCalledOnce();
      expectPostbackCookiesCleared();
    });

    it('When a purchase is paid with the coupon of another affiliate, then the collaborator attribution is forgotten too', async () => {
      await sendPostbackForStoredPaymentData({
        [AnalyticsStorageKey.CouponCode]: 'AFFIOFFER',
        [AnalyticsStorageKey.PriceId]: ANY_CAMPAIGN_PLAN,
      });

      expectPostbackCookiesCleared();
    });

    it('When the collaborator endpoint fails, then the collaborator attribution is forgotten anyway', async () => {
      fetchMock.mockRejectedValue(new Error('Network error'));

      await sendPostbackForStoredPaymentData({ [AnalyticsStorageKey.PriceId]: ANY_CAMPAIGN_PLAN });

      expectPostbackCookiesCleared();
    });

    it('When the purchase does not come from a collaborator with its own postback, then the postback cookies are cleared anyway', async () => {
      givenCookies({});
      givenStoredPaymentData({
        [AnalyticsStorageKey.IsFirstPurchase]: 'true',
        [AnalyticsStorageKey.CouponCode]: PARTNER_COUPON,
      });

      await sendPurchasePostback();

      expect(fetchMock).not.toHaveBeenCalled();
      expectPostbackCookiesCleared();
    });
  });
});
