CREATE TABLE "request_logs" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "request_logs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" uuid,
	"team_id" uuid,
	"key_id" uuid,
	"model" text,
	"provider" text,
	"prompt_tokens" integer DEFAULT 0,
	"completion_tokens" integer DEFAULT 0,
	"cost_inr" numeric(12, 6) DEFAULT '0',
	"latency_ms" integer,
	"status" integer,
	"user_tag" text,
	"feature_tag" text,
	"created_by" bigint,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX "request_logs_org_created_at_idx" ON "request_logs" USING btree ("org_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "request_logs_org_team_created_at_idx" ON "request_logs" USING btree ("org_id","team_id","created_at" DESC NULLS LAST);