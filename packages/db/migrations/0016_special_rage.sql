ALTER TABLE "sales" ADD COLUMN "service_charge_tax_percent" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "service_charge_tax_category" varchar(2);--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "tip_amount" numeric(12, 4);