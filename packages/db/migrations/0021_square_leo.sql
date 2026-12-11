CREATE TABLE "dining_tab_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"local_id" uuid NOT NULL,
	"tab_id" uuid NOT NULL,
	"item_id" uuid,
	"kind" varchar(20) NOT NULL,
	"payload" jsonb NOT NULL,
	"user_id" uuid,
	"approved_by" uuid,
	"device_id" uuid,
	"occurred_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "dining_tab_events" ADD CONSTRAINT "dining_tab_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dining_tab_events" ADD CONSTRAINT "dining_tab_events_tab_id_dining_tabs_id_fk" FOREIGN KEY ("tab_id") REFERENCES "public"."dining_tabs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dining_tab_events" ADD CONSTRAINT "dining_tab_events_item_id_dining_tab_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."dining_tab_items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dining_tab_events" ADD CONSTRAINT "dining_tab_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dining_tab_events" ADD CONSTRAINT "dining_tab_events_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_dining_tab_events_local_id" ON "dining_tab_events" USING btree ("local_id");--> statement-breakpoint
CREATE INDEX "idx_dining_tab_events_tab" ON "dining_tab_events" USING btree ("tab_id","occurred_at");