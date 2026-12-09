CREATE TYPE "public"."vehicle_kind" AS ENUM('car', 'motorcycle', 'quad', 'watercraft');--> statement-breakpoint
ALTER TYPE "public"."body_type" ADD VALUE 'sport';--> statement-breakpoint
ALTER TYPE "public"."body_type" ADD VALUE 'naked';--> statement-breakpoint
ALTER TYPE "public"."body_type" ADD VALUE 'cruiser';--> statement-breakpoint
ALTER TYPE "public"."body_type" ADD VALUE 'touring';--> statement-breakpoint
ALTER TYPE "public"."body_type" ADD VALUE 'adventure';--> statement-breakpoint
ALTER TYPE "public"."body_type" ADD VALUE 'off_road';--> statement-breakpoint
ALTER TYPE "public"."body_type" ADD VALUE 'scooter';--> statement-breakpoint
ALTER TYPE "public"."body_type" ADD VALUE 'atv';--> statement-breakpoint
ALTER TYPE "public"."body_type" ADD VALUE 'utv';--> statement-breakpoint
ALTER TYPE "public"."body_type" ADD VALUE 'jet_ski';--> statement-breakpoint
ALTER TYPE "public"."body_type" ADD VALUE 'boat';--> statement-breakpoint
ALTER TYPE "public"."body_type" ADD VALUE 'yacht';--> statement-breakpoint
ALTER TABLE "car_makes" DROP CONSTRAINT "car_makes_name_unique";--> statement-breakpoint
ALTER TABLE "car_makes" ADD COLUMN "kind" "vehicle_kind" DEFAULT 'car' NOT NULL;--> statement-breakpoint
ALTER TABLE "vehicles" ADD COLUMN "kind" "vehicle_kind" DEFAULT 'car' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "car_makes_kind_name_uq" ON "car_makes" USING btree ("kind","name");--> statement-breakpoint
-- Starting brands for motorcycles, quad bikes and watercraft (admins can add, edit or hide them).
INSERT INTO "car_makes" ("kind", "name", "name_ar") VALUES
('motorcycle', 'BMW', 'بي إم دبليو'),
('motorcycle', 'Honda', 'هوندا'),
('motorcycle', 'Yamaha', 'ياماها'),
('motorcycle', 'Ducati', 'دوكاتي'),
('motorcycle', 'Harley-Davidson', 'هارلي ديفيدسون'),
('motorcycle', 'Suzuki', 'سوزوكي'),
('motorcycle', 'Kawasaki', 'كاواساكي'),
('motorcycle', 'Can-Am', 'كان-آم'),
('motorcycle', 'Vespa', 'فيسبا'),
('motorcycle', 'MV Agusta', 'إم في أغوستا'),
('motorcycle', 'KTM', 'كي تي إم'),
('motorcycle', 'Triumph', 'ترايمف'),
('motorcycle', 'Aprilia', 'أبريليا'),
('quad', 'Polaris', 'بولاريس'),
('quad', 'Yamaha', 'ياماها'),
('quad', 'Honda', 'هوندا'),
('quad', 'Suzuki', 'سوزوكي'),
('quad', 'CFMOTO', 'سي إف موتو'),
('quad', 'Can-Am', 'كان-آم'),
('watercraft', 'Sea-Doo', 'سي دو'),
('watercraft', 'Yamaha', 'ياماها'),
('watercraft', 'Kawasaki', 'كاواساكي'),
('watercraft', 'Gulf Craft', 'غلف كرافت'),
('watercraft', 'Azimut', 'أزيموت'),
('watercraft', 'Sunseeker', 'صن سيكر'),
('watercraft', 'Princess', 'برنسيس'),
('watercraft', 'Beneteau', 'بينيتو'),
('watercraft', 'Boston Whaler', 'بوسطن ويلر')
ON CONFLICT ("kind", "name") DO NOTHING;