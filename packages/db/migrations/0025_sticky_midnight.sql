CREATE TABLE "document_scan_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"scan_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"raw_text" varchar(300) NOT NULL,
	"quantity" numeric(12, 4),
	"unit_text" varchar(40),
	"unit_price" numeric(12, 4),
	"line_total" numeric(12, 4),
	"code" varchar(100),
	"state" varchar(10) DEFAULT 'unmatched' NOT NULL,
	"flags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"candidates" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"variant_id" uuid,
	"unit_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "document_scans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"kind" varchar(10) NOT NULL,
	"status" varchar(12) DEFAULT 'reading' NOT NULL,
	"page_keys" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"content_hash" varchar(64),
	"extracted" jsonb,
	"party_name" varchar(200),
	"supplier_id" uuid,
	"customer_id" uuid,
	"invoice_number" varchar(100),
	"invoice_date" date,
	"written_total" numeric(12, 4),
	"paid" boolean DEFAULT true NOT NULL,
	"model" varchar(80),
	"cost_usd" numeric(12, 6) DEFAULT '0' NOT NULL,
	"error" text,
	"result_type" varchar(10),
	"result_id" uuid,
	"created_by" uuid,
	"committed_by" uuid,
	"committed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "product_aliases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"party_type" varchar(10) NOT NULL,
	"party_id" uuid,
	"alias_key" varchar(300) NOT NULL,
	"variant_id" uuid NOT NULL,
	"unit_id" uuid,
	"uses" integer DEFAULT 1 NOT NULL,
	"last_used_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "uq_product_aliases" UNIQUE NULLS NOT DISTINCT("tenant_id","party_type","party_id","alias_key")
);
--> statement-breakpoint
ALTER TABLE "document_scan_lines" ADD CONSTRAINT "document_scan_lines_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_scan_lines" ADD CONSTRAINT "document_scan_lines_scan_id_document_scans_id_fk" FOREIGN KEY ("scan_id") REFERENCES "public"."document_scans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_scan_lines" ADD CONSTRAINT "document_scan_lines_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_scan_lines" ADD CONSTRAINT "document_scan_lines_unit_id_variant_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."variant_units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_scans" ADD CONSTRAINT "document_scans_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_scans" ADD CONSTRAINT "document_scans_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_scans" ADD CONSTRAINT "document_scans_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_scans" ADD CONSTRAINT "document_scans_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_scans" ADD CONSTRAINT "document_scans_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_scans" ADD CONSTRAINT "document_scans_committed_by_users_id_fk" FOREIGN KEY ("committed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_aliases" ADD CONSTRAINT "product_aliases_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_aliases" ADD CONSTRAINT "product_aliases_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_aliases" ADD CONSTRAINT "product_aliases_unit_id_variant_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."variant_units"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_document_scan_lines_scan" ON "document_scan_lines" USING btree ("scan_id","position");--> statement-breakpoint
CREATE INDEX "idx_document_scans_list" ON "document_scans" USING btree ("tenant_id","kind","created_at");--> statement-breakpoint
CREATE INDEX "idx_document_scans_hash" ON "document_scans" USING btree ("tenant_id","content_hash");--> statement-breakpoint
CREATE INDEX "idx_product_aliases_variant" ON "product_aliases" USING btree ("variant_id");