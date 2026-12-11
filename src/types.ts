export interface PurchaseBuyer {
  id: string;
  email: string;
}

export interface CouponCodeData {
  codeId: string;
  codeName: string;
  amountOff?: number;
  percentOff?: number;
}

export interface PlanPrice {
  id: string;
  currency: string;
  bytes: number;
  interval: 'month' | 'year' | 'lifetime';
  decimalAmount: number;
}

export interface PriceWithTax {
  price: PlanPrice;
}

export type PostbackValue = 'affiliateClickId' | 'subId' | 'cpaAmount';

export interface PostbackPartner {
  couponCode: string;
  postbackUrl: string;
  cpaAmountByPriceId: Record<string, number>;
  params: Record<string, PostbackValue>;
}

export interface ActivePostbackPartner extends PostbackPartner {
  utmSource: string;
}
