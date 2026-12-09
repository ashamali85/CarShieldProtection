import type { BodyType } from "@/db/schema";

/** The kinds of vehicle the shop works on, in the order they are offered. Pure module. */
export const VEHICLE_KINDS = ["car", "motorcycle", "quad", "watercraft"] as const;
export type VehicleKind = (typeof VEHICLE_KINDS)[number];

/** The types (body styles) each kind has, in the order they are offered. */
export const BODY_TYPES_BY_KIND: Record<VehicleKind, BodyType[]> = {
  car: ["sedan", "suv", "coupe", "convertible", "hatchback", "wagon", "pickup", "minivan", "van"],
  motorcycle: ["sport", "naked", "cruiser", "touring", "adventure", "off_road", "scooter"],
  quad: ["atv", "utv"],
  watercraft: ["jet_ski", "boat", "yacht"],
};

export const ALL_BODY_TYPES: BodyType[] = VEHICLE_KINDS.flatMap((k) => BODY_TYPES_BY_KIND[k]);

export const isVehicleKind = (v: string): v is VehicleKind => (VEHICLE_KINDS as readonly string[]).includes(v);

/** Whether a type belongs to a kind (e.g. a car brand can't get a "jet ski" model). */
export const bodyFitsKind = (body: string, kind: VehicleKind) => (BODY_TYPES_BY_KIND[kind] as string[]).includes(body);
