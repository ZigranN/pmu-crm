CREATE TABLE "studio_ai_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"studio_id" uuid NOT NULL,
	"auto_reply_enabled" boolean DEFAULT false NOT NULL,
	"emergency_kill_switch" boolean DEFAULT false NOT NULL,
	"default_mode" text DEFAULT 'HUMAN' NOT NULL,
	"italian_strict_validation" boolean DEFAULT true NOT NULL,
	"allowed_quote_services" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_ai_settings_default_mode_check" CHECK ("studio_ai_settings"."default_mode" in ('AUTO', 'HUMAN', 'PAUSED'))
);
--> statement-breakpoint
CREATE TABLE "studio_knowledge_base" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"studio_id" uuid NOT NULL,
	"category" text NOT NULL,
	"title" text NOT NULL,
	"content_it" text NOT NULL,
	"keywords" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"is_approved" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_kb_category_check" CHECK ("studio_knowledge_base"."category" in ('brows', 'lips', 'eyeliner', 'touch_up', 'removal', 'consultation', 'aftercare', 'pricing', 'policies')),
	CONSTRAINT "studio_kb_version_check" CHECK ("studio_knowledge_base"."version" > 0)
);
--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "auto_reply_mode" text DEFAULT 'AUTO' NOT NULL;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "last_staff_intervention_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "studio_ai_settings" ADD CONSTRAINT "studio_ai_settings_studio_id_studios_id_fk" FOREIGN KEY ("studio_id") REFERENCES "public"."studios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_knowledge_base" ADD CONSTRAINT "studio_knowledge_base_studio_id_studios_id_fk" FOREIGN KEY ("studio_id") REFERENCES "public"."studios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "studio_ai_settings_studio_id_unique" ON "studio_ai_settings" USING btree ("studio_id");--> statement-breakpoint
CREATE INDEX "studio_kb_studio_category_idx" ON "studio_knowledge_base" USING btree ("studio_id","category");--> statement-breakpoint
CREATE INDEX "studio_kb_studio_approved_idx" ON "studio_knowledge_base" USING btree ("studio_id","is_approved");--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_auto_reply_mode_check" CHECK ("conversations"."auto_reply_mode" in ('AUTO', 'HUMAN', 'PAUSED'));