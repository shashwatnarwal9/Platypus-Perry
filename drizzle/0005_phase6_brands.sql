CREATE TABLE "brand_configs" (
	"tenant_id" uuid NOT NULL,
	"brand" text NOT NULL,
	"config" jsonb NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "brand_configs_tenant_id_brand_pk" PRIMARY KEY("tenant_id","brand")
);
--> statement-breakpoint
ALTER TABLE "brand_configs" ADD CONSTRAINT "brand_configs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;