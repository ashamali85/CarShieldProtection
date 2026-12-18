import {
  pgTable,
  pgEnum,
  uuid,
  text,
  integer,
  boolean,
  timestamp,
  date,
  serial,
  index,
  uniqueIndex,
  jsonb,
  doublePrecision,
  primaryKey,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/**
 * Money is stored as integer fils (1 KWD = 1000 fils) to avoid rounding errors.
 */

export const userRole = pgEnum("user_role", ["admin", "staff", "technician"]);

export const serviceCategory = pgEnum("service_category", [
  "ppf",
  "ceramic",
  "tint",
  "detailing",
  "full_package",
  "other",
]);

export const jobStatus = pgEnum("job_status", [
  "scheduled",
  "in_progress",
  "quality_check",
  "completed",
  "delivered",
  "cancelled",
]);

export const invoiceStatus = pgEnum("invoice_status", [
  "unpaid",
  "partial",
  "paid",
  "void",
]);

export const paymentMethod = pgEnum("payment_method", [
  "cash",
  "knet",
  "card",
  "transfer",
  /** A payment link sent to the customer (e.g. a KNET/MyFatoorah link). */
  "link",
  /** WAMD instant payment (phone-number transfer). */
  "wamd",
]);

export const warrantyStatus = pgEnum("warranty_status", ["active", "void"]);

/** One row per signed-in browser. Signing out deletes it, so a copied cookie stops working too. */
export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    index("sessions_user_idx").on(t.userId),
    index("sessions_expires_idx").on(t.expiresAt),
  ],
);

/** Failed sign-in counters per email and per IP address, for locking out password guessing. */
export const loginAttempts = pgTable("login_attempts", {
  key: text("key").primaryKey(),
  failures: integer("failures").notNull().default(0),
  windowStart: timestamp("window_start", { withTimezone: true })
    .notNull()
    .defaultNow(),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
});

/**
 * Who did what and when. Entries are only ever added, never changed or deleted. The person's name and
 * email are copied in so the history still reads correctly after an account is renamed or deleted.
 */
export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    userId: uuid("user_id"),
    userName: text("user_name"),
    userEmail: text("user_email"),
    /** e.g. "job.create"; the first part is the area. */
    action: text("action").notNull(),
    entityType: text("entity_type"),
    entityId: text("entity_id"),
    /** What it was about, as people know it: a job code, a customer's name, an email address. */
    entityLabel: text("entity_label"),
    /** Extra facts (amounts, old → new values). Never passwords. */
    details: jsonb("details").$type<Record<string, unknown>>(),
    ip: text("ip"),
  },
  (t) => [
    index("audit_log_at_idx").on(t.at.desc()),
    index("audit_log_user_idx").on(t.userId, t.at.desc()),
    index("audit_log_action_idx").on(t.action, t.at.desc()),
  ],
);

/** Running number per document type and year, for JB-/INV-/WR- codes. */
export const docCounters = pgTable(
  "doc_counters",
  {
    kind: text("kind").notNull(),
    year: integer("year").notNull(),
    last: integer("last").notNull(),
  },
  (t) => [primaryKey({ columns: [t.kind, t.year] })],
);

/** A role and the permissions it grants (see src/lib/permissions.ts). The system Admin role always has everything. */
export const roles = pgTable("roles", {
  id: uuid("id").primaryKey().defaultRandom(),
  key: text("key").notNull().unique(),
  nameEn: text("name_en").notNull(),
  nameAr: text("name_ar").notNull(),
  permissions: text("permissions")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  system: boolean("system").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  /** Bumped on password change; sessions signed with an older version stop working. */
  sessionVersion: integer("session_version").notNull().default(0),
  /** Legacy fixed role, kept for history; access now comes from roleId. */
  role: userRole("role").notNull().default("staff"),
  roleId: uuid("role_id")
    .notNull()
    .references(() => roles.id, { onDelete: "restrict" }),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const customers = pgTable(
  "customers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    phone: text("phone").notNull(),
    email: text("email"),
    civilId: text("civil_id"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("customers_phone_idx").on(t.phone)],
);

export const bodyType = pgEnum("body_type", [
  "sedan",
  "hatchback",
  "coupe",
  "convertible",
  "suv",
  "pickup",
  "van",
  "minivan",
  "wagon",
  // Motorcycles
  "sport",
  "naked",
  "cruiser",
  "touring",
  "adventure",
  "off_road",
  "scooter",
  // Quad bikes
  "atv",
  "utv",
  // Watercraft
  "jet_ski",
  "boat",
  "yacht",
]);

/** What kind of vehicle a brand (and a customer's vehicle) is. */
export const vehicleKind = pgEnum("vehicle_kind", [
  "car",
  "motorcycle",
  "quad",
  "watercraft",
]);

/** Vehicle catalog used by the vehicle picker: kind → brand → type → model → year. */
export const carMakes = pgTable(
  "car_makes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Car, motorcycle, quad bike or watercraft: the same brand name can exist once per kind. */
    kind: vehicleKind("kind").notNull().default("car"),
    name: text("name").notNull(),
    nameAr: text("name_ar").notNull(),
    /** Custom logo uploaded by an admin (a small data: URL). Null means use the bundled logo for the brand, if any. */
    logoUrl: text("logo_url"),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex("car_makes_kind_name_uq").on(t.kind, t.name)],
);

export const carModels = pgTable(
  "car_models",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    makeId: uuid("make_id")
      .notNull()
      .references(() => carMakes.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    bodyType: bodyType("body_type").notNull(),
    yearFrom: integer("year_from").notNull(),
    /** Null while the model is still on sale. */
    yearTo: integer("year_to"),
    active: boolean("active").notNull().default(true),
  },
  (t) => [
    uniqueIndex("car_models_make_name_body_uq").on(
      t.makeId,
      t.name,
      t.bodyType,
    ),
    index("car_models_make_idx").on(t.makeId),
  ],
);

export const vehicles = pgTable(
  "vehicles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    kind: vehicleKind("kind").notNull().default("car"),
    make: text("make").notNull(),
    model: text("model").notNull(),
    /** Set when the car was picked from the catalog; make/model text stays as a snapshot. */
    modelId: uuid("model_id").references(() => carModels.id, {
      onDelete: "set null",
    }),
    bodyType: bodyType("body_type"),
    year: integer("year"),
    color: text("color"),
    plateNumber: text("plate_number").notNull(),
    vin: text("vin"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("vehicles_customer_idx").on(t.customerId),
    index("vehicles_plate_idx").on(t.plateNumber),
  ],
);

export const services = pgTable("services", {
  id: uuid("id").primaryKey().defaultRandom(),
  nameEn: text("name_en").notNull(),
  nameAr: text("name_ar").notNull(),
  category: serviceCategory("category").notNull().default("other"),
  priceFils: integer("price_fils").notNull().default(0),
  /** No fixed price: staff enter the price on each job (priceFils is unused then). */
  priceOnJob: boolean("price_on_job").notNull().default(false),
  warrantyMonths: integer("warranty_months").notNull().default(0),
  /** False for a service that uses no material: its jobs go to quality check without the material question. */
  usesMaterial: boolean("uses_material").notNull().default(true),
  active: boolean("active").notNull().default(true),
  /** Set when a service that was used on jobs is deleted: it leaves the catalog, its history stays. */
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    number: serial("number").notNull().unique(),
    /** Display number, e.g. JB-2026-0068 (see src/lib/doc-numbers.ts). */
    code: text("code").notNull().unique(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    vehicleId: uuid("vehicle_id")
      .notNull()
      .references(() => vehicles.id, { onDelete: "restrict" }),
    technicianId: uuid("technician_id").references(() => users.id, {
      onDelete: "set null",
    }),
    status: jobStatus("status").notNull().default("scheduled"),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    discountFils: integer("discount_fils").notNull().default(0),
    /** Percentage discount in basis points (1,000 = 10%); when set it replaces discountFils. */
    discountPercentBp: integer("discount_percent_bp"),
    /** Quality-check items ticked (see QC_CHECKS in src/lib/pricing.ts), who ticked them and when. */
    qcChecks: text("qc_checks")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    qcCheckedBy: uuid("qc_checked_by").references(() => users.id, {
      onDelete: "set null",
    }),
    qcCheckedAt: timestamp("qc_checked_at", { withTimezone: true }),
    notes: text("notes"),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("jobs_status_idx").on(t.status),
    index("jobs_customer_idx").on(t.customerId),
    index("jobs_vehicle_idx").on(t.vehicleId),
  ],
);

export const jobItems = pgTable(
  "job_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    serviceId: uuid("service_id").references(() => services.id, {
      onDelete: "set null",
    }),
    /** Snapshot of the service names and terms at the time of the job. */
    nameEn: text("name_en").notNull(),
    nameAr: text("name_ar").notNull(),
    priceFils: integer("price_fils").notNull(),
    /** The price was entered on this job (the service has no fixed price), so it may be edited here. */
    priceOnJob: boolean("price_on_job").notNull().default(false),
    /** For a job-priced service: what was done on this job, printed under the service on the invoice. */
    description: text("description"),
    quantity: integer("quantity").notNull().default(1),
    warrantyMonths: integer("warranty_months").notNull().default(0),
  },
  (t) => [index("job_items_job_idx").on(t.jobId)],
);

export const invoices = pgTable("invoices", {
  id: uuid("id").primaryKey().defaultRandom(),
  number: serial("number").notNull().unique(),
  /** Display number, e.g. INV-2026-0035. */
  code: text("code").notNull().unique(),
  /** Long random secret for the customer's read-only invoice link (/[lang]/i/<token>). */
  shareToken: text("share_token").unique(),
  jobId: uuid("job_id")
    .notNull()
    .unique()
    .references(() => jobs.id, { onDelete: "restrict" }),
  subtotalFils: integer("subtotal_fils").notNull(),
  discountFils: integer("discount_fils").notNull().default(0),
  /** Set when the discount was a percentage, for display. */
  discountPercentBp: integer("discount_percent_bp"),
  totalFils: integer("total_fils").notNull(),
  status: invoiceStatus("status").notNull().default("unpaid"),
  issuedAt: timestamp("issued_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const payments = pgTable(
  "payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => invoices.id, { onDelete: "cascade" }),
    amountFils: integer("amount_fils").notNull(),
    method: paymentMethod("method").notNull(),
    reference: text("reference"),
    receivedBy: uuid("received_by").references(() => users.id, {
      onDelete: "set null",
    }),
    /** The money account the payment went into. */
    accountId: uuid("account_id").references(() => glAccounts.id, { onDelete: "restrict" }),
    paidAt: timestamp("paid_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("payments_invoice_idx").on(t.invoiceId)],
);

export const warranties = pgTable(
  "warranties",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** e.g. WR-2026-0012 */
    code: text("code").notNull().unique(),
    /** The code used before WR- numbering (e.g. CSP-2026-00068-1), still searchable. */
    legacyCode: text("legacy_code"),
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    jobItemId: uuid("job_item_id")
      .notNull()
      .unique()
      .references(() => jobItems.id, { onDelete: "cascade" }),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    vehicleId: uuid("vehicle_id")
      .notNull()
      .references(() => vehicles.id, { onDelete: "cascade" }),
    nameEn: text("name_en").notNull(),
    nameAr: text("name_ar").notNull(),
    startsOn: date("starts_on").notNull(),
    endsOn: date("ends_on").notNull(),
    status: warrantyStatus("status").notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("warranties_ends_idx").on(t.endsOn)],
);

/**
 * Inventory quantities are stored as integer thousandths of a unit ("milli")
 * so 1.5 m of film is 1500 and arithmetic stays exact.
 */
export const inventoryUnit = pgEnum("inventory_unit", [
  "piece",
  "roll",
  "meter",
  "sqm",
  "ml",
  "liter",
  "box",
  "pack",
]);

export const movementReason = pgEnum("movement_reason", [
  "job",
  "job_reversal",
  "restock",
  "adjustment",
]);

export const inventoryItems = pgTable("inventory_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  nameEn: text("name_en").notNull(),
  nameAr: text("name_ar").notNull(),
  brand: text("brand"),
  model: text("model"),
  /** Window film darkness in percent (visible light passed), when the item is a tint film. */
  tintPercent: integer("tint_percent"),
  sku: text("sku"),
  unit: inventoryUnit("unit").notNull().default("piece"),
  onHandMilli: integer("on_hand_milli").notNull().default(0),
  reorderLevelMilli: integer("reorder_level_milli").notNull().default(0),
  unitCostFils: integer("unit_cost_fils"),
  /**
   * Weighted-average cost per unit, kept unrounded (fractions of a fils matter for cheap units
   * such as ml). Falls back to unitCostFils when no purchase has been recorded with a price.
   */
  avgCostFils: doublePrecision("avg_cost_fils"),
  active: boolean("active").notNull().default(true),
  /** Set when an item with stock history is deleted: it leaves the list but its history stays for the reports. */
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** How much of each inventory item one unit of a service consumes. */
export const serviceMaterials = pgTable(
  "service_materials",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    serviceId: uuid("service_id")
      .notNull()
      .references(() => services.id, { onDelete: "cascade" }),
    itemId: uuid("item_id")
      .notNull()
      .references(() => inventoryItems.id, { onDelete: "cascade" }),
    quantityMilli: integer("quantity_milli").notNull(),
  },
  (t) => [
    uniqueIndex("service_materials_service_item_uq").on(t.serviceId, t.itemId),
  ],
);

/** Every stock change. Job consumption is recorded per job item so it can be reversed exactly. */
export const inventoryMovements = pgTable(
  "inventory_movements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => inventoryItems.id, { onDelete: "cascade" }),
    deltaMilli: integer("delta_milli").notNull(),
    reason: movementReason("reason").notNull(),
    jobId: uuid("job_id").references(() => jobs.id, { onDelete: "set null" }),
    jobItemId: uuid("job_item_id").references(() => jobItems.id, {
      onDelete: "set null",
    }),
    note: text("note"),
    /**
     * Cost per unit (fils per whole unit) at the time of the movement: the purchase price for a
     * restock, the item's average cost for everything else. Null on rows recorded before costs.
     */
    unitCostFils: doublePrecision("unit_cost_fils"),
    /** Restocks only: exactly what was paid for the delivery (used for cash flow). */
    totalCostFils: integer("total_cost_fils"),
    /** Restocks only: who it was bought from and how it was paid. */
    supplier: text("supplier"),
    paidWith: paymentMethod("paid_with"),
    /** Restocks paid on the spot: the money account that paid. Empty when it was billed, or already recorded as an expense. */
    accountId: uuid("account_id").references(() => glAccounts.id, { onDelete: "restrict" }),
    /** Restocks bought on credit: the supplier's bill. */
    billId: uuid("bill_id").references(() => bills.id, { onDelete: "set null" }),
    /** Count corrections: why the stock changed (count, wastage, loss, damage). */
    /** Restocks paid through an expense already recorded (so the money is not counted a second time). */
    expenseId: uuid("expense_id").references(() => expenses.id, { onDelete: "set null" }),
    adjustReason: text("adjust_reason"),
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("inventory_movements_item_idx").on(t.itemId),
    index("inventory_movements_job_idx").on(t.jobId),
  ],
);

export type InventoryItem = typeof inventoryItems.$inferSelect;
export type InventoryUnit = (typeof inventoryUnit.enumValues)[number];
export type MovementReason = (typeof movementReason.enumValues)[number];

/** Why a job reached quality check without taking material from stock. */
export const materialNoteKind = pgEnum("material_note_kind", ["wastage", "sample"]);

/**
 * A job that used no stock: either leftover offcuts (wastage), recorded with the material and how
 * much so wastage use can be reported, or a sample test. Stock is not changed by these.
 */
export const jobMaterialNotes = pgTable(
  "job_material_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    kind: materialNoteKind("kind").notNull(),
    itemId: uuid("item_id").references(() => inventoryItems.id, { onDelete: "set null" }),
    /** Wastage only: how much of the item, in thousandths of its unit. */
    quantityMilli: integer("quantity_milli"),
    note: text("note"),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("job_material_notes_job_idx").on(t.jobId), index("job_material_notes_created_idx").on(t.createdAt)],
);

export type User = typeof users.$inferSelect;
export type Customer = typeof customers.$inferSelect;
export type Vehicle = typeof vehicles.$inferSelect;
// ───────────────────────────── HR ─────────────────────────────
// Leave days are whole days. Fractional "unpaid-equivalent" days (e.g. sick leave at 75% pay)
// are stored in hundredths of a day; overtime hours in hundredths of an hour.

export const employeeStatus = pgEnum("employee_status", [
  "active",
  "terminated",
]);
export const gender = pgEnum("gender", ["male", "female"]);
export const contractType = pgEnum("contract_type", ["unlimited", "fixed"]);
export const separationReason = pgEnum("separation_reason", [
  "resignation",
  "termination",
  "contract_end",
  "retirement",
  "death",
  "other",
]);
export const leaveStatus = pgEnum("leave_status", [
  "pending",
  "approved",
  "rejected",
  "cancelled",
]);
export const payrollStatus = pgEnum("payroll_status", [
  "draft",
  "approved",
  "paid",
]);

export const employees = pgTable(
  "employees",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: serial("code").notNull().unique(),
    /** Optional link to an app login (e.g. a technician who also uses the system). */
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    fullName: text("full_name").notNull(),
    fullNameAr: text("full_name_ar"),
    gender: gender("gender").notNull().default("male"),
    nationality: text("nationality").notNull(),
    /** Kuwaiti nationals are insured with PIFSS; contributions are deducted in payroll. */
    isKuwaiti: boolean("is_kuwaiti").notNull().default(false),
    dateOfBirth: date("date_of_birth"),
    phone: text("phone"),
    email: text("email"),
    jobTitle: text("job_title").notNull(),
    department: text("department"),
    hireDate: date("hire_date").notNull(),
    contractType: contractType("contract_type").notNull().default("unlimited"),
    contractEnd: date("contract_end"),
    civilId: text("civil_id"),
    civilIdExpiry: date("civil_id_expiry"),
    passportNo: text("passport_no"),
    passportExpiry: date("passport_expiry"),
    residencyExpiry: date("residency_expiry"),
    basicSalaryFils: integer("basic_salary_fils").notNull(),
    housingAllowanceFils: integer("housing_allowance_fils")
      .notNull()
      .default(0),
    transportAllowanceFils: integer("transport_allowance_fils")
      .notNull()
      .default(0),
    otherAllowanceFils: integer("other_allowance_fils").notNull().default(0),
    /** Salary registered with PIFSS; null = basic + fixed allowances. */
    pifssSalaryFils: integer("pifss_salary_fils"),
    /** Annual-leave days carried in when the employee was added (for existing staff). */
    /** Null: annual leave counts from the hire date. A number: the balance on the day the employee was added, counting on from then. */
    leaveOpeningDays: integer("leave_opening_days"),
    bankName: text("bank_name"),
    iban: text("iban"),
    status: employeeStatus("status").notNull().default("active"),
    endDate: date("end_date"),
    separationReason: separationReason("separation_reason"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("employees_status_idx").on(t.status)],
);

/** One pay band of a leave type: the next `days` days are paid at `pct` %. `days: null` = no limit. */
export type PayTier = { days: number | null; pct: number };

export const leaveTypes = pgTable("leave_types", {
  id: uuid("id").primaryKey().defaultRandom(),
  code: text("code").notNull().unique(),
  nameEn: text("name_en").notNull(),
  nameAr: text("name_ar").notNull(),
  /** Days allowed per period; null = no limit. */
  allowanceDays: integer("allowance_days"),
  /** "year" = per calendar year, "service" = once in the employee's service, "accrual" = earned monthly (annual leave). */
  period: text("period")
    .$type<"year" | "service" | "accrual" | "event">()
    .notNull()
    .default("year"),
  /** Pay bands applied in order to days taken within the period. */
  payTiers: jsonb("pay_tiers").$type<PayTier[]>().notNull(),
  minServiceMonths: integer("min_service_months").notNull().default(0),
  femaleOnly: boolean("female_only").notNull().default(false),
  active: boolean("active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
});

export const leaveRequests = pgTable(
  "leave_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    leaveTypeId: uuid("leave_type_id")
      .notNull()
      .references(() => leaveTypes.id, { onDelete: "restrict" }),
    startDate: date("start_date").notNull(),
    endDate: date("end_date").notNull(),
    days: integer("days").notNull(),
    status: leaveStatus("status").notNull().default("approved"),
    /** How the days split across pay bands, worked out when approved. */
    payBreakdown:
      jsonb("pay_breakdown").$type<{ days: number; pct: number }[]>(),
    /** Days of pay lost, in hundredths (e.g. 10 days at 75% = 250). */
    unpaidCentiDays: integer("unpaid_centi_days").notNull().default(0),
    reason: text("reason"),
    decidedById: uuid("decided_by_id").references(() => users.id, {
      onDelete: "set null",
    }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdById: uuid("created_by_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("leave_requests_employee_idx").on(t.employeeId),
    index("leave_requests_dates_idx").on(t.startDate, t.endDate),
  ],
);

export const payrollRuns = pgTable(
  "payroll_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    year: integer("year").notNull(),
    month: integer("month").notNull(),
    status: payrollStatus("status").notNull().default("draft"),
    notes: text("notes"),
    createdById: uuid("created_by_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    /** The money account salaries were paid from. */
    paidAccountId: uuid("paid_account_id").references(() => glAccounts.id, { onDelete: "restrict" }),
    /** Total end-of-service liability for all staff at the end of this month, worked out when the run is approved. */
    eosLiabilityFils: integer("eos_liability_fils"),
  },
  (t) => [uniqueIndex("payroll_runs_period_uq").on(t.year, t.month)],
);

export const payslips = pgTable(
  "payslips",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => payrollRuns.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "restrict" }),
    /** Snapshot of the employee at the time of the run. */
    employeeName: text("employee_name").notNull(),
    jobTitle: text("job_title").notNull(),
    isKuwaiti: boolean("is_kuwaiti").notNull(),
    iban: text("iban"),
    bankName: text("bank_name"),
    /** Calendar days employed in the month (for joiners and leavers). */
    daysEmployed: integer("days_employed").notNull(),
    daysInMonth: integer("days_in_month").notNull(),
    basicFils: integer("basic_fils").notNull(),
    housingFils: integer("housing_fils").notNull(),
    transportFils: integer("transport_fils").notNull(),
    otherAllowanceFils: integer("other_allowance_fils").notNull(),
    overtimeNormalCentiHours: integer("overtime_normal_centi_hours")
      .notNull()
      .default(0),
    overtimeRestCentiHours: integer("overtime_rest_centi_hours")
      .notNull()
      .default(0),
    overtimeHolidayCentiHours: integer("overtime_holiday_centi_hours")
      .notNull()
      .default(0),
    overtimeFils: integer("overtime_fils").notNull().default(0),
    bonusFils: integer("bonus_fils").notNull().default(0),
    unpaidLeaveCentiDays: integer("unpaid_leave_centi_days")
      .notNull()
      .default(0),
    unpaidLeaveFils: integer("unpaid_leave_fils").notNull().default(0),
    absenceDays: integer("absence_days").notNull().default(0),
    absenceFils: integer("absence_fils").notNull().default(0),
    otherDeductionFils: integer("other_deduction_fils").notNull().default(0),
    pifssEmployeeFils: integer("pifss_employee_fils").notNull().default(0),
    pifssEmployerFils: integer("pifss_employer_fils").notNull().default(0),
    grossFils: integer("gross_fils").notNull(),
    deductionsFils: integer("deductions_fils").notNull(),
    netFils: integer("net_fils").notNull(),
    note: text("note"),
  },
  (t) => [uniqueIndex("payslips_run_employee_uq").on(t.runId, t.employeeId)],
);

/** Payroll rules (PIFSS rates and caps, overtime multipliers, daily-rate divisor). One row, id = 1. */
export const hrSettings = pgTable("hr_settings", {
  id: integer("id").primaryKey().default(1),
  settings: jsonb("settings").$type<HrSettings>().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export type HrSettings = {
  /** Monthly salary ÷ this = daily wage (used for unpaid leave, absence and leave encashment). */
  dailyRateDivisor: number;
  /** Standard working hours per day, for the hourly overtime rate. */
  hoursPerDay: number;
  overtimeNormalPct: number;
  overtimeRestDayPct: number;
  overtimeHolidayPct: number;
  pifss: {
    /** Upper limit of the basic-insurance band, in fils. */
    basicCapFils: number;
    /** Upper limit of the supplementary band (and of the other contributions), in fils. */
    totalCapFils: number;
    /** Upper limit for the financial-remuneration contribution, in fils. */
    remunerationCapFils: number;
    employee: {
      basic: number;
      supplementary: number;
      pensionIncrease: number;
      unemployment: number;
      remuneration: number;
    };
    employer: {
      basic: number;
      supplementary: number;
      pensionIncrease: number;
      unemployment: number;
    };
  };
};

export type Employee = typeof employees.$inferSelect;
export type LeaveType = typeof leaveTypes.$inferSelect;
export type LeaveRequest = typeof leaveRequests.$inferSelect;
export type PayrollRun = typeof payrollRuns.$inferSelect;
export type Payslip = typeof payslips.$inferSelect;
export type EmployeeStatus = (typeof employeeStatus.enumValues)[number];
export type SeparationReason = (typeof separationReason.enumValues)[number];
export type LeaveStatus = (typeof leaveStatus.enumValues)[number];
export type PayrollStatus = (typeof payrollStatus.enumValues)[number];

// ─────────────────────────── Finance ───────────────────────────

/** "operating" costs go to the P&L; "asset" purchases (equipment) only to the cash flow as investing. */
/** operating = a running cost; asset = something bought to keep; inventory = stock bought for resale (a cost only when used on a job). */
export const expenseKind = pgEnum("expense_kind", ["operating", "asset", "inventory"]);
export const cashEntryKind = pgEnum("cash_entry_kind", [
  "capital_in",
  "owner_drawing",
  "loan_received",
  "loan_repayment",
  "other_income",
  "deposit_paid",
  "deposit_refund",
]);

export const expenseCategories = pgTable("expense_categories", {
  id: uuid("id").primaryKey().defaultRandom(),
  code: text("code").notNull().unique(),
  nameEn: text("name_en").notNull(),
  nameAr: text("name_ar").notNull(),
  kind: expenseKind("kind").notNull().default("operating"),
  active: boolean("active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  /** The ledger account this category posts to. Empty while a category still awaits reclassification. */
  accountId: uuid("account_id").references(() => glAccounts.id, { onDelete: "restrict" }),
});

export const expenses = pgTable(
  "expenses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    date: date("date").notNull(),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => expenseCategories.id, { onDelete: "restrict" }),
    description: text("description").notNull(),
    amountFils: integer("amount_fils").notNull(),
    method: paymentMethod("method").notNull(),
    vendor: text("vendor"),
    reference: text("reference"),
    /** The money account it was paid from. */
    accountId: uuid("account_id").references(() => glAccounts.id, { onDelete: "restrict" }),
    /** Set when this is a payment against a recurring contract (e.g. rent); the P&L uses the contract's accrual instead. */
    contractId: uuid("contract_id").references(() => recurringCosts.id, {
      onDelete: "restrict",
    }),
    /** Optional period the payment covers (e.g. a year of insurance); the P&L spreads it evenly over these days. */
    periodFrom: date("period_from"),
    periodTo: date("period_to"),
    createdById: uuid("created_by_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("expenses_date_idx").on(t.date),
    index("expenses_category_idx").on(t.categoryId),
    index("expenses_contract_idx").on(t.contractId),
  ],
);

/** A recurring cost charged every month whether paid or not, e.g. a workshop lease. */
export const recurringCosts = pgTable("recurring_costs", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  categoryId: uuid("category_id")
    .notNull()
    .references(() => expenseCategories.id, { onDelete: "restrict" }),
  vendor: text("vendor"),
  startDate: date("start_date").notNull(),
  endDate: date("end_date"),
  /** Day of the month the payment falls due (1–28). */
  dueDay: integer("due_day").notNull().default(1),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** The monthly amount of a recurring cost from a date onwards (a rent change adds a row). */
export const recurringCostRates = pgTable(
  "recurring_cost_rates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    contractId: uuid("contract_id")
      .notNull()
      .references(() => recurringCosts.id, { onDelete: "cascade" }),
    effectiveFrom: date("effective_from").notNull(),
    monthlyFils: integer("monthly_fils").notNull(),
  },
  (t) => [
    uniqueIndex("recurring_cost_rates_contract_from_idx").on(
      t.contractId,
      t.effectiveFrom,
    ),
  ],
);

/** Money in or out that is neither a sale nor an expense: owner capital, drawings, loans, other income. */
export const cashEntries = pgTable(
  "cash_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    date: date("date").notNull(),
    kind: cashEntryKind("kind").notNull(),
    amountFils: integer("amount_fils").notNull(),
    method: paymentMethod("method").notNull(),
    description: text("description"),
    /** The money account it went into or came out of. */
    accountId: uuid("account_id").references(() => glAccounts.id, { onDelete: "restrict" }),
    createdById: uuid("created_by_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("cash_entries_date_idx").on(t.date)],
);

/** Opening cash position the cash-flow statement starts from. One row, id = 1. */
export const financeSettings = pgTable("finance_settings", {
  id: integer("id").primaryKey().default(1),
  openingCashFils: integer("opening_cash_fils").notNull().default(0),
  openingDate: date("opening_date").notNull(),
  /** Books are closed up to and including this date: nothing can be posted on or before it. */
  lockedThrough: date("locked_through"),
  /** The last day the monthly automatic postings (accruals, amortization, depreciation) were brought up to date. */
  schedulesThrough: date("schedules_through"),
  /** Default life given to a new fixed asset, in months. */
  assetLifeMonths: integer("asset_life_months").notNull().default(12),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// ─────────────────────────── General ledger ───────────────────────────

export const glAccountType = pgEnum("gl_account_type", ["asset", "liability", "equity", "revenue", "expense"]);
/** Set on accounts that hold money. "clearing" is money customers have paid that has not reached the bank yet (KNET, card and Link settlements). */
export const moneyKind = pgEnum("money_kind", ["bank", "cash", "petty_cash", "prepaid_card", "credit_card", "clearing"]);

/** The chart of accounts. Codes: 1xxx assets, 2xxx liabilities, 3xxx equity, 4xxx revenue, 5xxx–6xxx expenses. */
export const glAccounts = pgTable("gl_accounts", {
  id: uuid("id").primaryKey().defaultRandom(),
  code: text("code").notNull().unique(),
  nameEn: text("name_en").notNull(),
  nameAr: text("name_ar").notNull(),
  type: glAccountType("type").notNull(),
  /** Set on the accounts the app posts to by itself (receivables, inventory, …); those can be renamed but not removed. */
  systemKey: text("system_key").unique(),
  /** What kind of money account this is; empty for every other account. */
  moneyKind: moneyKind("money_kind"),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * One balanced set of debits and credits. Entries are never edited: a correction is a new entry
 * that reverses the old one. The database refuses an entry whose debits and credits differ.
 */
export const journalEntries = pgTable(
  "journal_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Display number, e.g. JE-2026-0001. */
    code: text("code").notNull().unique(),
    date: date("date").notNull(),
    memo: text("memo"),
    /** What created it: "manual", "expense", "invoice", "payment", … and that record's id. */
    sourceType: text("source_type").notNull().default("manual"),
    sourceId: uuid("source_id"),
    /** Set on a reversal: the entry it cancels. */
    reversesId: uuid("reverses_id"),
    createdById: uuid("created_by_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("journal_entries_date_idx").on(t.date), index("journal_entries_source_idx").on(t.sourceType, t.sourceId)],
);

/** One side of an entry: an amount in fils as either a debit or a credit, never both. */
export const journalLines = pgTable(
  "journal_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    entryId: uuid("entry_id")
      .notNull()
      .references(() => journalEntries.id, { onDelete: "restrict" }),
    lineNo: integer("line_no").notNull(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => glAccounts.id, { onDelete: "restrict" }),
    debitFils: integer("debit_fils").notNull().default(0),
    creditFils: integer("credit_fils").notNull().default(0),
    memo: text("memo"),
  },
  (t) => [
    index("journal_lines_entry_idx").on(t.entryId),
    index("journal_lines_account_idx").on(t.accountId),
    check("journal_lines_one_side", sql`${t.debitFils} >= 0 and ${t.creditFils} >= 0 and (${t.debitFils} > 0) <> (${t.creditFils} > 0)`),
  ],
);

/** A partner (owner) of the business. Money put in goes to the capital account; drawings and profit shares go to the current account. */
export const partners = pgTable("partners", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  nameAr: text("name_ar").notNull(),
  /** Ownership in hundredths of a percent (2500 = 25%). */
  ownershipBp: integer("ownership_bp").notNull(),
  capitalAccountId: uuid("capital_account_id")
    .notNull()
    .references(() => glAccounts.id, { onDelete: "restrict" }),
  currentAccountId: uuid("current_account_id")
    .notNull()
    .references(() => glAccounts.id, { onDelete: "restrict" }),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** Which partner(s) a capital or drawing entry belongs to, and how much each (one entry can be split between partners). */
export const cashEntryShares = pgTable(
  "cash_entry_shares",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    cashEntryId: uuid("cash_entry_id")
      .notNull()
      .references(() => cashEntries.id, { onDelete: "cascade" }),
    partnerId: uuid("partner_id")
      .notNull()
      .references(() => partners.id, { onDelete: "restrict" }),
    amountFils: integer("amount_fils").notNull(),
  },
  (t) => [uniqueIndex("cash_entry_shares_entry_partner_uq").on(t.cashEntryId, t.partnerId)],
);

/** The money account each payment method normally lands in or leaves from (e.g. KNET → payments on the way). */
export const paymentMethodAccounts = pgTable("payment_method_accounts", {
  method: paymentMethod("method").primaryKey(),
  accountId: uuid("account_id")
    .notNull()
    .references(() => glAccounts.id, { onDelete: "restrict" }),
});

/** Money moved between two of the business's own accounts (bank to petty cash, card settlements reaching the bank, …). */
export const transfers = pgTable(
  "transfers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    date: date("date").notNull(),
    fromAccountId: uuid("from_account_id")
      .notNull()
      .references(() => glAccounts.id, { onDelete: "restrict" }),
    toAccountId: uuid("to_account_id")
      .notNull()
      .references(() => glAccounts.id, { onDelete: "restrict" }),
    amountFils: integer("amount_fils").notNull(),
    description: text("description"),
    createdById: uuid("created_by_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("transfers_date_idx").on(t.date)],
);

export type Transfer = typeof transfers.$inferSelect;

// ─────────────────────────── Suppliers and bills ───────────────────────────

export const suppliers = pgTable("suppliers", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull().unique(),
  phone: text("phone"),
  notes: text("notes"),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** Something bought now and paid later. It is owed to the supplier until its payments add up to the amount. */
export const bills = pgTable(
  "bills",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Display number, e.g. BILL-2026-0001. */
    code: text("code").notNull().unique(),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => suppliers.id, { onDelete: "restrict" }),
    date: date("date").notNull(),
    dueDate: date("due_date").notNull(),
    description: text("description").notNull(),
    amountFils: integer("amount_fils").notNull(),
    /** What it was for: an expense category … */
    categoryId: uuid("category_id").references(() => expenseCategories.id, { onDelete: "restrict" }),
    /** … or, for stock bought on credit, the ledger account directly (inventory). */
    accountId: uuid("account_id").references(() => glAccounts.id, { onDelete: "restrict" }),
    reference: text("reference"),
    createdById: uuid("created_by_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("bills_supplier_idx").on(t.supplierId), index("bills_due_idx").on(t.dueDate)],
);

export const billPayments = pgTable(
  "bill_payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    billId: uuid("bill_id")
      .notNull()
      .references(() => bills.id, { onDelete: "restrict" }),
    date: date("date").notNull(),
    amountFils: integer("amount_fils").notNull(),
    method: paymentMethod("method").notNull(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => glAccounts.id, { onDelete: "restrict" }),
    reference: text("reference"),
    createdById: uuid("created_by_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("bill_payments_bill_idx").on(t.billId)],
);

/**
 * One month's automatic posting for something that builds up over time: a recurring cost's
 * monthly charge ("accrual"), a prepaid expense's monthly share ("amortization"), or a fixed
 * asset's monthly depreciation ("depreciation"). `refId` is the contract, expense or asset.
 */
export const ledgerSchedules = pgTable(
  "ledger_schedules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind").notNull(),
    refId: uuid("ref_id").notNull(),
    /** "YYYY-MM". */
    month: text("month").notNull(),
    amountFils: integer("amount_fils").notNull(),
  },
  (t) => [uniqueIndex("ledger_schedules_uq").on(t.kind, t.refId, t.month)],
);

/** The fixed asset register. Each asset loses value evenly over its life (straight line). */
export const fixedAssets = pgTable("fixed_assets", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  acquiredOn: date("acquired_on").notNull(),
  costFils: integer("cost_fils").notNull(),
  lifeMonths: integer("life_months").notNull(),
  /** The expense that bought it, when it came from one. */
  expenseId: uuid("expense_id")
    .unique()
    .references(() => expenses.id, { onDelete: "cascade" }),
  /** … or the supplier bill that bought it. */
  billId: uuid("bill_id")
    .unique()
    .references(() => bills.id, { onDelete: "cascade" }),
  /** Set when it is sold or scrapped: depreciation stops after this date. */
  disposedOn: date("disposed_on"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** A bank statement checked against the books: which ledger lines it confirmed. */
export const reconciliations = pgTable("reconciliations", {
  id: uuid("id").primaryKey().defaultRandom(),
  accountId: uuid("account_id")
    .notNull()
    .references(() => glAccounts.id, { onDelete: "restrict" }),
  statementDate: date("statement_date").notNull(),
  statementBalanceFils: integer("statement_balance_fils").notNull(),
  createdById: uuid("created_by_id").references(() => users.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const reconciledLines = pgTable("reconciled_lines", {
  lineId: uuid("line_id")
    .primaryKey()
    .references(() => journalLines.id, { onDelete: "cascade" }),
  reconciliationId: uuid("reconciliation_id")
    .notNull()
    .references(() => reconciliations.id, { onDelete: "cascade" }),
});

/** A financial year that has been closed: its profit moved to retained earnings (and, if shared out, to the partners). */
export const yearClosings = pgTable("year_closings", {
  id: uuid("id").primaryKey().defaultRandom(),
  year: integer("year").notNull().unique(),
  profitFils: integer("profit_fils").notNull(),
  /** True once the year's profit has been shared out to the partners' current accounts. */
  allocated: boolean("allocated").notNull().default(false),
  createdById: uuid("created_by_id").references(() => users.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export type Supplier = typeof suppliers.$inferSelect;
export type Bill = typeof bills.$inferSelect;
export type BillPayment = typeof billPayments.$inferSelect;
export type FixedAsset = typeof fixedAssets.$inferSelect;
export type Partner = typeof partners.$inferSelect;
export type MoneyKind = (typeof moneyKind.enumValues)[number];
export type GlAccount = typeof glAccounts.$inferSelect;
export type GlAccountType = (typeof glAccountType.enumValues)[number];
export type JournalEntry = typeof journalEntries.$inferSelect;
export type JournalLine = typeof journalLines.$inferSelect;

export type ExpenseCategory = typeof expenseCategories.$inferSelect;
export type Expense = typeof expenses.$inferSelect;
export type CashEntry = typeof cashEntries.$inferSelect;
export type CashEntryKind = (typeof cashEntryKind.enumValues)[number];
export type RecurringCost = typeof recurringCosts.$inferSelect;
export type RecurringCostRate = typeof recurringCostRates.$inferSelect;
export type PaymentMethod = (typeof paymentMethod.enumValues)[number];

export type CarMake = typeof carMakes.$inferSelect;
export type CarModel = typeof carModels.$inferSelect;
export type BodyType = (typeof bodyType.enumValues)[number];
export type Service = typeof services.$inferSelect;
export type Job = typeof jobs.$inferSelect;
export type JobItem = typeof jobItems.$inferSelect;
export type Invoice = typeof invoices.$inferSelect;
export type Payment = typeof payments.$inferSelect;
export type Warranty = typeof warranties.$inferSelect;

export type JobStatus = (typeof jobStatus.enumValues)[number];
export type UserRole = (typeof userRole.enumValues)[number];
export type Role = typeof roles.$inferSelect;
export type ServiceCategory = (typeof serviceCategory.enumValues)[number];
export type InvoiceStatus = (typeof invoiceStatus.enumValues)[number];
