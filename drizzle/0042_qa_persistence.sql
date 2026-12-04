CREATE TABLE "qa_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"studio_id" uuid NOT NULL,
	"owner_user_id" text NOT NULL,
	"sequence" integer NOT NULL,
	"role" text NOT NULL,
	"content" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "qa_messages_sequence_check" CHECK ("qa_messages"."sequence" > 0),
	CONSTRAINT "qa_messages_role_check" CHECK ("qa_messages"."role" in ('user', 'assistant'))
);
--> statement-breakpoint
CREATE TABLE "qa_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"studio_id" uuid NOT NULL,
	"owner_user_id" text NOT NULL,
	"synthetic_profile" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"structured_memory" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "qa_sessions_profile_object_check" CHECK (jsonb_typeof("qa_sessions"."synthetic_profile") = 'object'),
	CONSTRAINT "qa_sessions_memory_object_check" CHECK (jsonb_typeof("qa_sessions"."structured_memory") = 'object')
);
--> statement-breakpoint
CREATE UNIQUE INDEX "qa_sessions_id_studio_owner_unique" ON "qa_sessions" USING btree ("id","studio_id","owner_user_id");--> statement-breakpoint
ALTER TABLE "qa_messages" ADD CONSTRAINT "qa_messages_session_scope_fk" FOREIGN KEY ("session_id","studio_id","owner_user_id") REFERENCES "public"."qa_sessions"("id","studio_id","owner_user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qa_sessions" ADD CONSTRAINT "qa_sessions_studio_id_studios_id_fk" FOREIGN KEY ("studio_id") REFERENCES "public"."studios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qa_sessions" ADD CONSTRAINT "qa_sessions_owner_user_id_user_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "qa_messages_session_sequence_unique" ON "qa_messages" USING btree ("session_id","sequence");--> statement-breakpoint
CREATE INDEX "qa_sessions_studio_owner_idx" ON "qa_sessions" USING btree ("studio_id","owner_user_id","created_at");