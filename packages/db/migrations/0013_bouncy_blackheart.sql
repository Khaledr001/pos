ALTER TABLE "web_orders" ADD COLUMN "hold_reason" varchar(200);--> statement-breakpoint
ALTER TABLE "web_orders" ADD COLUMN "held_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "web_payments" ADD COLUMN "refund_ref" varchar(64);