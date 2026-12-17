CREATE TABLE "receptionist_memories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"studio_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"conversation_id" uuid,
	"memory_type" text NOT NULL,
	"memory_key" text NOT NULL,
	"value" jsonb NOT NULL,
	"source" text NOT NULL,
	"status" text DEFAULT 'unverified' NOT NULL,
	"confidence" integer,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"verified_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"invalidated_at" timestamp with time zone,
	CONSTRAINT "receptionist_memories_type_check" CHECK ("receptionist_memories"."memory_type" in ('preference','interest','question','fact','request','continuity','correction','staff_context')),
	CONSTRAINT "receptionist_memories_source_check" CHECK ("receptionist_memories"."source" in ('customer','staff','inference')),
	CONSTRAINT "receptionist_memories_status_check" CHECK (("receptionist_memories"."status" = 'verified' and "receptionist_memories"."verified_at" is not null and "receptionist_memories"."source" <> 'inference' or "receptionist_memories"."status" = 'unverified' and "receptionist_memories"."verified_at" is null)),
	CONSTRAINT "receptionist_memories_value_check" CHECK (coalesce(jsonb_typeof("receptionist_memories"."value") = 'object' and jsonb_typeof("receptionist_memories"."value"->'text') = 'string' and length(trim("receptionist_memories"."value"->>'text')) between 1 and 2000 and "receptionist_memories"."value" - 'text' = '{}'::jsonb, false)),
	CONSTRAINT "receptionist_memories_key_check" CHECK (length(trim("receptionist_memories"."memory_key")) between 1 and 100),
	CONSTRAINT "receptionist_memories_version_check" CHECK ("receptionist_memories"."version" > 0),
	CONSTRAINT "receptionist_memories_confidence_check" CHECK ("receptionist_memories"."confidence" is null or "receptionist_memories"."confidence" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "receptionist_memory_sources" (
	"memory_id" uuid NOT NULL,
	"studio_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"message_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "conversation_messages_memory_identity" ON "conversation_messages" USING btree ("id","studio_id","client_id");--> statement-breakpoint
CREATE UNIQUE INDEX "conversations_memory_identity" ON "conversations" USING btree ("id","studio_id","client_id");--> statement-breakpoint
CREATE UNIQUE INDEX "receptionist_memories_identity" ON "receptionist_memories" USING btree ("id","studio_id","client_id");--> statement-breakpoint
ALTER TABLE "receptionist_memories" ADD CONSTRAINT "receptionist_memories_client_fk" FOREIGN KEY ("client_id","studio_id") REFERENCES "public"."clients"("id","studio_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receptionist_memories" ADD CONSTRAINT "receptionist_memories_conversation_fk" FOREIGN KEY ("conversation_id","studio_id","client_id") REFERENCES "public"."conversations"("id","studio_id","client_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receptionist_memory_sources" ADD CONSTRAINT "receptionist_memory_sources_memory_fk" FOREIGN KEY ("memory_id","studio_id","client_id") REFERENCES "public"."receptionist_memories"("id","studio_id","client_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receptionist_memory_sources" ADD CONSTRAINT "receptionist_memory_sources_message_fk" FOREIGN KEY ("message_id","studio_id","client_id") REFERENCES "public"."conversation_messages"("id","studio_id","client_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "receptionist_memories_client_fact_unique" ON "receptionist_memories" USING btree ("studio_id","client_id","memory_type","memory_key") WHERE "receptionist_memories"."invalidated_at" is null and "receptionist_memories"."conversation_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "receptionist_memories_conversation_fact_unique" ON "receptionist_memories" USING btree ("studio_id","client_id","conversation_id","memory_type","memory_key") WHERE "receptionist_memories"."invalidated_at" is null and "receptionist_memories"."conversation_id" is not null;--> statement-breakpoint
CREATE INDEX "receptionist_memories_scope_idx" ON "receptionist_memories" USING btree ("studio_id","client_id","invalidated_at","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "receptionist_memory_sources_unique" ON "receptionist_memory_sources" USING btree ("memory_id","message_id");--> statement-breakpoint
CREATE INDEX "receptionist_memory_sources_message_idx" ON "receptionist_memory_sources" USING btree ("studio_id","client_id","message_id");