/** Every way money can be paid or received, in the order forms show them (matches the payment_method enum). Pure module. */
export const PAYMENT_METHODS = ["cash", "knet", "card", "transfer", "link", "wamd"] as const;
export type PaymentMethodKey = (typeof PAYMENT_METHODS)[number];
