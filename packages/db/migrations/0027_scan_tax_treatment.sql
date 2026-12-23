ALTER TABLE "document_scans" ADD COLUMN "party_details" jsonb;--> statement-breakpoint
ALTER TABLE "document_scans" ADD COLUMN "tax_treatment" varchar(10);--> statement-breakpoint
SELECT set_config('app.is_platform_admin', 'on', true);--> statement-breakpoint
UPDATE "document_scans" SET "tax_treatment" = CASE WHEN "prices_include_tax" THEN 'included' ELSE 'added' END WHERE "prices_include_tax" IS NOT NULL;
