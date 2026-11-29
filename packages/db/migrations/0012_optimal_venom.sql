ALTER TABLE "storefront_payment_accounts" ALTER COLUMN "secret_key" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "storefront_payment_accounts" ALTER COLUMN "webhook_secret" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "storefront_payment_accounts" ADD COLUMN "mode" varchar(10) DEFAULT 'live' NOT NULL;--> statement-breakpoint
ALTER TABLE "storefront_payment_accounts" ADD COLUMN "credentials_enc" text;--> statement-breakpoint
ALTER TABLE "storefront_payment_accounts" ADD COLUMN "token_cache_enc" text;--> statement-breakpoint
ALTER TABLE "storefront_payment_accounts" ADD COLUMN "token_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "storefront_payment_accounts" ADD COLUMN "refresh_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "storefront_payment_accounts" ADD COLUMN "last_test_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "storefront_payment_accounts" ADD COLUMN "last_test_ok" boolean;--> statement-breakpoint
ALTER TABLE "storefront_payment_accounts" ADD COLUMN "last_test_message" varchar(300);--> statement-breakpoint
ALTER TABLE "web_payments" ADD COLUMN "provider_txn_id" varchar(64);--> statement-breakpoint
ALTER TABLE "web_payments" ADD COLUMN "refunded_amount" numeric(12, 4) DEFAULT '0' NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_web_payments_pending" ON "web_payments" USING btree ("provider","created_at") WHERE status = 'pending';