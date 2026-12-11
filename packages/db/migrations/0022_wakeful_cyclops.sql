CREATE TABLE "recipe_components" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"variant_id" uuid,
	"modifier_id" uuid,
	"component_variant_id" uuid NOT NULL,
	"quantity" numeric(12, 4) NOT NULL,
	"waste_percent" numeric(5, 2) DEFAULT '0' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "ck_recipe_components_one_owner" CHECK ((variant_id IS NULL) <> (modifier_id IS NULL)),
	CONSTRAINT "ck_recipe_components_quantity_positive" CHECK (quantity > 0)
);
--> statement-breakpoint
ALTER TABLE "sale_items" ADD COLUMN "components" jsonb;--> statement-breakpoint
ALTER TABLE "recipe_components" ADD CONSTRAINT "recipe_components_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_components" ADD CONSTRAINT "recipe_components_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_components" ADD CONSTRAINT "recipe_components_modifier_id_modifiers_id_fk" FOREIGN KEY ("modifier_id") REFERENCES "public"."modifiers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_components" ADD CONSTRAINT "recipe_components_component_variant_id_product_variants_id_fk" FOREIGN KEY ("component_variant_id") REFERENCES "public"."product_variants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_recipe_components_variant" ON "recipe_components" USING btree ("variant_id","component_variant_id") WHERE variant_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_recipe_components_modifier" ON "recipe_components" USING btree ("modifier_id","component_variant_id") WHERE modifier_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_recipe_components_component" ON "recipe_components" USING btree ("component_variant_id");