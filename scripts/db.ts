/**
 * Database maintenance: `npm run db:migrate` and `npm run db:seed`.
 * Works against Neon (postgres://…) or a local PGlite folder (pglite://./.pglite).
 */
import "dotenv/config";
import bcrypt from "bcryptjs";
import { and, eq, sql } from "drizzle-orm";
import * as schema from "../src/db/schema";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set (see .env.example).");
  process.exit(1);
}

async function connect() {
  if (url!.startsWith("pglite://")) {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const client = new PGlite(url!.slice("pglite://".length) || "./.pglite");
    const db = drizzle(client, { schema });
    return {
      db,
      migrate: () => migrate(db, { migrationsFolder: "./drizzle" }),
      close: () => client.close(),
    };
  }
  const { Pool } = await import("@neondatabase/serverless");
  const { drizzle } = await import("drizzle-orm/neon-serverless");
  const { migrate } = await import("drizzle-orm/neon-serverless/migrator");
  const pool = new Pool({ connectionString: url });
  const db = drizzle(pool, { schema });
  return {
    db,
    migrate: () => migrate(db, { migrationsFolder: "./drizzle" }),
    close: () => pool.end(),
  };
}

const SERVICES: (typeof schema.services.$inferInsert)[] = [
  { nameEn: "Full body PPF (clear)", nameAr: "حماية كاملة للهيكل (شفاف)", category: "ppf", priceFils: 650_000, warrantyMonths: 120 },
  { nameEn: "Front package PPF", nameAr: "حماية الواجهة الأمامية", category: "ppf", priceFils: 220_000, warrantyMonths: 120 },
  { nameEn: "Matte PPF full body", nameAr: "حماية كاملة مطفية", category: "ppf", priceFils: 750_000, warrantyMonths: 120 },
  { nameEn: "Ceramic coating 9H", nameAr: "طلاء سيراميك 9H", category: "ceramic", priceFils: 120_000, warrantyMonths: 36 },
  { nameEn: "Window tint (ceramic film)", nameAr: "تظليل نوافذ (فيلم سيراميك)", category: "tint", priceFils: 85_000, warrantyMonths: 60 },
  { nameEn: "Windshield protection film", nameAr: "فيلم حماية الزجاج الأمامي", category: "tint", priceFils: 45_000, warrantyMonths: 12 },
  { nameEn: "Interior detailing", nameAr: "تنظيف داخلي شامل", category: "detailing", priceFils: 25_000, warrantyMonths: 0 },
  { nameEn: "Paint correction & polish", nameAr: "تصحيح وتلميع الطلاء", category: "detailing", priceFils: 60_000, warrantyMonths: 0 },
];

type CatalogFile = {
  brands: { name: string; nameAr: string; models: { name: string; bodies: schema.BodyType[]; from: number; to: number | null }[] }[];
};

/** Loads data/car-catalog.json. Safe to re-run: existing rows get updated year ranges. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function loadCatalog(db: any) {
  const { readFileSync } = await import("node:fs");
  const data: CatalogFile = JSON.parse(readFileSync("data/car-catalog.json", "utf8"));
  let models = 0;
  for (const brand of data.brands) {
    await db.insert(schema.carMakes).values({ name: brand.name, nameAr: brand.nameAr }).onConflictDoNothing();
    const [make] = await db.select().from(schema.carMakes).where(and(eq(schema.carMakes.kind, "car"), eq(schema.carMakes.name, brand.name))).limit(1);
    const rows = brand.models.flatMap((m) =>
      m.bodies.map((bodyType) => ({ makeId: make.id, name: m.name, bodyType, yearFrom: m.from, yearTo: m.to })),
    );
    for (let i = 0; i < rows.length; i += 200) {
      await db
        .insert(schema.carModels)
        .values(rows.slice(i, i + 200))
        .onConflictDoUpdate({
          target: [schema.carModels.makeId, schema.carModels.name, schema.carModels.bodyType],
          set: { yearFrom: sql`excluded.year_from`, yearTo: sql`excluded.year_to` },
        });
    }
    models += rows.length;
  }
  console.log(`Catalog loaded: ${data.brands.length} brands, ${models} model/body rows.`);
}

async function main() {
  const cmd = process.argv[2];
  const conn = await connect();
  try {
    if (cmd === "migrate") {
      await conn.migrate();
      console.log("Migrations applied.");
    } else if (cmd === "seed") {
      const email = (process.env.ADMIN_EMAIL ?? "admin@carshield.local").toLowerCase();
      // A known default password is only allowed for the local development database.
      const local = (process.env.DATABASE_URL ?? "").startsWith("pglite:");
      const password = process.env.ADMIN_PASSWORD ?? (local ? "ChangeMe123!" : "");
      if (!local && password.length < 12) {
        throw new Error("Set ADMIN_PASSWORD (at least 12 characters) to create the first admin on a real database.");
      }
      const existing = await conn.db.select().from(schema.users).limit(1);
      if (existing.length === 0) {
        // The Admin role is created by the roles migration.
        const [admin] = await conn.db.select({ id: schema.roles.id }).from(schema.roles).where(eq(schema.roles.key, "admin")).limit(1);
        await conn.db.insert(schema.users).values({
          name: "Administrator",
          email,
          passwordHash: await bcrypt.hash(password, 10),
          role: "admin",
          roleId: admin.id,
        });
        console.log(`Admin user created: ${email}`);
      } else {
        console.log("Users already exist; skipped admin user.");
      }
      const svc = await conn.db.select().from(schema.services).limit(1);
      if (svc.length === 0) {
        await conn.db.insert(schema.services).values(SERVICES);
        console.log(`Inserted ${SERVICES.length} starter services.`);
      } else {
        console.log("Services already exist; skipped.");
      }
    } else if (cmd === "catalog") {
      await loadCatalog(conn.db);
    } else {
      console.error("Usage: tsx scripts/db.ts <migrate|seed|catalog>");
      process.exitCode = 1;
    }
  } finally {
    await conn.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
