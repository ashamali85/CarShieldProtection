/** Service categories, in the order they are shown (must match the service_category enum). Pure module. */
export const SERVICE_CATEGORIES = ["ppf", "ceramic", "tint", "detailing", "full_package", "other"] as const;
export type ServiceCategory = (typeof SERVICE_CATEGORIES)[number];
