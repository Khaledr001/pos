CREATE TABLE "courier_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"courier" varchar(20) NOT NULL,
	"label" varchar(100) NOT NULL,
	"mode" varchar(8) DEFAULT 'sandbox' NOT NULL,
	"credentials_enc" text,
	"webhook_secret_enc" text,
	"callback_token" uuid DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid,
	"is_default" boolean DEFAULT false NOT NULL,
	"pickup" jsonb,
	"external_store_id" varchar(100),
	"defaults" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"token_cache_enc" text,
	"token_expires_at" timestamp with time zone,
	"is_active" boolean DEFAULT true NOT NULL,
	"last_test_at" timestamp with time zone,
	"last_test_ok" boolean,
	"last_test_message" varchar(300),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "courier_location_aliases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"courier" varchar(20) NOT NULL,
	"zone" varchar(20) NOT NULL,
	"area_text" varchar(200) NOT NULL,
	"location" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "courier_locations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"courier" varchar(20) NOT NULL,
	"level" varchar(10) NOT NULL,
	"external_id" varchar(50) NOT NULL,
	"parent_external_id" varchar(50),
	"name" varchar(200) NOT NULL,
	"name_local" varchar(200),
	"postcode" varchar(20),
	"refreshed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "courier_shipment_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"shipment_id" uuid NOT NULL,
	"source" varchar(10) NOT NULL,
	"raw_status" varchar(100),
	"status" varchar(30),
	"cod_collected" numeric(12, 4),
	"courier_fee" numeric(12, 4),
	"note" varchar(500),
	"payload" jsonb,
	"dedupe_key" varchar(200) NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "web_shipments" ALTER COLUMN "status" SET DEFAULT 'booked';--> statement-breakpoint
ALTER TABLE "web_shipments" ADD COLUMN "provider" varchar(20) DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "web_shipments" ADD COLUMN "account_id" uuid;--> statement-breakpoint
ALTER TABLE "web_shipments" ADD COLUMN "external_id" varchar(100);--> statement-breakpoint
ALTER TABLE "web_shipments" ADD COLUMN "merchant_ref" varchar(60);--> statement-breakpoint
ALTER TABLE "web_shipments" ADD COLUMN "raw_status" varchar(100);--> statement-breakpoint
ALTER TABLE "web_shipments" ADD COLUMN "status_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "web_shipments" ADD COLUMN "cod_amount" numeric(12, 4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "web_shipments" ADD COLUMN "cod_collected" numeric(12, 4);--> statement-breakpoint
ALTER TABLE "web_shipments" ADD COLUMN "courier_fee" numeric(12, 4);--> statement-breakpoint
ALTER TABLE "web_shipments" ADD COLUMN "currency" varchar(3);--> statement-breakpoint
ALTER TABLE "web_shipments" ADD COLUMN "weight_kg" numeric(12, 4);--> statement-breakpoint
ALTER TABLE "web_shipments" ADD COLUMN "parcel" jsonb;--> statement-breakpoint
ALTER TABLE "web_shipments" ADD COLUMN "label_key" varchar(300);--> statement-breakpoint
ALTER TABLE "web_shipments" ADD COLUMN "booked_by" uuid;--> statement-breakpoint
ALTER TABLE "web_shipments" ADD COLUMN "delivered_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "web_shipments" ADD COLUMN "returned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "web_shipments" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "web_shipments" ADD COLUMN "needs_attention" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "web_shipments" ADD COLUMN "attention_reason" varchar(300);--> statement-breakpoint
ALTER TABLE "web_shipments" ADD COLUMN "handover_state" varchar(10) DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "web_shipments" ADD COLUMN "remitted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "web_shipments" ADD COLUMN "remittance_ref" varchar(100);--> statement-breakpoint
ALTER TABLE "web_shipments" ADD COLUMN "next_poll_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "web_shipments" ADD COLUMN "last_polled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "web_shipments" ADD COLUMN "poll_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "web_shipments" ADD COLUMN "last_error" varchar(300);--> statement-breakpoint
ALTER TABLE "courier_accounts" ADD CONSTRAINT "courier_accounts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "courier_accounts" ADD CONSTRAINT "courier_accounts_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "courier_location_aliases" ADD CONSTRAINT "courier_location_aliases_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "courier_locations" ADD CONSTRAINT "courier_locations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "courier_shipment_events" ADD CONSTRAINT "courier_shipment_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "courier_shipment_events" ADD CONSTRAINT "courier_shipment_events_shipment_id_web_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."web_shipments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_courier_accounts_callback" ON "courier_accounts" USING btree ("callback_token");--> statement-breakpoint
CREATE INDEX "idx_courier_accounts_tenant" ON "courier_accounts" USING btree ("tenant_id","courier");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_courier_location_aliases" ON "courier_location_aliases" USING btree ("tenant_id","courier","zone","area_text");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_courier_locations" ON "courier_locations" USING btree ("tenant_id","courier","level","external_id");--> statement-breakpoint
CREATE INDEX "idx_courier_locations_parent" ON "courier_locations" USING btree ("tenant_id","courier","level","parent_external_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_courier_shipment_events_dedupe" ON "courier_shipment_events" USING btree ("shipment_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "idx_courier_shipment_events_shipment" ON "courier_shipment_events" USING btree ("shipment_id","occurred_at");--> statement-breakpoint
ALTER TABLE "web_shipments" ADD CONSTRAINT "web_shipments_account_id_courier_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."courier_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "web_shipments" ADD CONSTRAINT "web_shipments_booked_by_users_id_fk" FOREIGN KEY ("booked_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_web_shipments_live_booking" ON "web_shipments" USING btree ("order_id") WHERE provider <> 'manual' AND status NOT IN ('cancelled', 'failed');--> statement-breakpoint
CREATE UNIQUE INDEX "uq_web_shipments_external" ON "web_shipments" USING btree ("account_id","external_id") WHERE external_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_web_shipments_merchant_ref" ON "web_shipments" USING btree ("tenant_id","merchant_ref") WHERE merchant_ref IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_web_shipments_poll" ON "web_shipments" USING btree ("next_poll_at") WHERE next_poll_at IS NOT NULL AND status NOT IN ('delivered', 'partially_delivered', 'returned', 'cancelled', 'failed');--> statement-breakpoint
-- Shipments typed in by hand before couriers were integrated used the old default, 'created'.
UPDATE "web_shipments" SET "status" = 'booked' WHERE "status" = 'created';
