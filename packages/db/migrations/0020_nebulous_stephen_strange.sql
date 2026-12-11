CREATE TABLE "dining_areas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"name" varchar(60) NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dining_tab_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"tab_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"product_name" varchar(300) NOT NULL,
	"variant_name" varchar(200),
	"sku" varchar(100),
	"quantity" numeric(12, 4) NOT NULL,
	"unit_price" numeric(12, 4) NOT NULL,
	"tax_percent" numeric(5, 2),
	"modifiers" jsonb,
	"kitchen_note" varchar(200),
	"seat" integer,
	"course" integer,
	"added_by" uuid,
	"added_at" timestamp with time zone NOT NULL,
	"sent_at" timestamp with time zone,
	"voided_at" timestamp with time zone,
	"voided_by" uuid,
	"void_approved_by" uuid,
	"void_reason" varchar(200),
	"void_was_made" integer,
	"comped_at" timestamp with time zone,
	"comped_by" uuid,
	"comp_approved_by" uuid,
	"comp_reason" varchar(200),
	"settled_sale_id" uuid,
	"local_id" uuid,
	"device_id" uuid,
	"synced_at" timestamp with time zone,
	"sync_status" varchar(20) DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dining_tables" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"area_id" uuid,
	"label" varchar(20) NOT NULL,
	"seats" integer DEFAULT 4 NOT NULL,
	"shape" varchar(10) DEFAULT 'square' NOT NULL,
	"x" integer DEFAULT 0 NOT NULL,
	"y" integer DEFAULT 0 NOT NULL,
	"w" integer DEFAULT 2 NOT NULL,
	"h" integer DEFAULT 2 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dining_tabs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"table_id" uuid,
	"table_label" varchar(20),
	"order_type" varchar(20) NOT NULL,
	"covers" integer,
	"label" varchar(60),
	"customer_id" uuid,
	"waiter_id" uuid,
	"status" varchar(10) DEFAULT 'open' NOT NULL,
	"opened_at" timestamp with time zone NOT NULL,
	"billed_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"merged_into_tab_id" uuid,
	"void_reason" varchar(200),
	"local_id" uuid,
	"device_id" uuid,
	"synced_at" timestamp with time zone,
	"sync_status" varchar(20) DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sale_items" ADD COLUMN "tab_item_id" uuid;--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "tab_id" uuid;--> statement-breakpoint
ALTER TABLE "dining_areas" ADD CONSTRAINT "dining_areas_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dining_areas" ADD CONSTRAINT "dining_areas_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dining_tab_items" ADD CONSTRAINT "dining_tab_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dining_tab_items" ADD CONSTRAINT "dining_tab_items_tab_id_dining_tabs_id_fk" FOREIGN KEY ("tab_id") REFERENCES "public"."dining_tabs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dining_tab_items" ADD CONSTRAINT "dining_tab_items_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dining_tab_items" ADD CONSTRAINT "dining_tab_items_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dining_tab_items" ADD CONSTRAINT "dining_tab_items_voided_by_users_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dining_tab_items" ADD CONSTRAINT "dining_tab_items_void_approved_by_users_id_fk" FOREIGN KEY ("void_approved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dining_tab_items" ADD CONSTRAINT "dining_tab_items_comped_by_users_id_fk" FOREIGN KEY ("comped_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dining_tab_items" ADD CONSTRAINT "dining_tab_items_comp_approved_by_users_id_fk" FOREIGN KEY ("comp_approved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dining_tab_items" ADD CONSTRAINT "dining_tab_items_settled_sale_id_sales_id_fk" FOREIGN KEY ("settled_sale_id") REFERENCES "public"."sales"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dining_tables" ADD CONSTRAINT "dining_tables_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dining_tables" ADD CONSTRAINT "dining_tables_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dining_tables" ADD CONSTRAINT "dining_tables_area_id_dining_areas_id_fk" FOREIGN KEY ("area_id") REFERENCES "public"."dining_areas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dining_tabs" ADD CONSTRAINT "dining_tabs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dining_tabs" ADD CONSTRAINT "dining_tabs_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dining_tabs" ADD CONSTRAINT "dining_tabs_table_id_dining_tables_id_fk" FOREIGN KEY ("table_id") REFERENCES "public"."dining_tables"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dining_tabs" ADD CONSTRAINT "dining_tabs_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dining_tabs" ADD CONSTRAINT "dining_tabs_waiter_id_users_id_fk" FOREIGN KEY ("waiter_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_dining_areas_branch" ON "dining_areas" USING btree ("branch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_dining_tab_items_local_id" ON "dining_tab_items" USING btree ("local_id") WHERE local_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_dining_tab_items_tab" ON "dining_tab_items" USING btree ("tab_id");--> statement-breakpoint
CREATE INDEX "idx_dining_tab_items_updated" ON "dining_tab_items" USING btree ("updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_dining_tables_branch_label" ON "dining_tables" USING btree ("branch_id","label") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "idx_dining_tables_branch" ON "dining_tables" USING btree ("branch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_dining_tabs_local_id" ON "dining_tabs" USING btree ("local_id") WHERE local_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_dining_tabs_branch_status" ON "dining_tabs" USING btree ("branch_id","status");--> statement-breakpoint
CREATE INDEX "idx_dining_tabs_updated" ON "dining_tabs" USING btree ("updated_at");