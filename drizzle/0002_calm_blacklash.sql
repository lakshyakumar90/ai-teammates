CREATE TABLE "telegram_connections" (
	"user_id" text PRIMARY KEY NOT NULL,
	"telegram_user_id" text NOT NULL,
	"telegram_chat_id" text NOT NULL,
	"default_bot_id" text,
	"paired_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "telegram_connections_telegram_user_id_unique" UNIQUE("telegram_user_id")
);
--> statement-breakpoint
CREATE TABLE "telegram_pair_tokens" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "telegram_topic_bindings" (
	"telegram_chat_id" text NOT NULL,
	"thread_id" integer DEFAULT 0 NOT NULL,
	"chat_id" text NOT NULL,
	CONSTRAINT "telegram_topic_bindings_telegram_chat_id_thread_id_pk" PRIMARY KEY("telegram_chat_id","thread_id")
);
--> statement-breakpoint
ALTER TABLE "telegram_connections" ADD CONSTRAINT "telegram_connections_default_bot_id_bots_id_fk" FOREIGN KEY ("default_bot_id") REFERENCES "public"."bots"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "telegram_topic_bindings" ADD CONSTRAINT "telegram_topic_bindings_chat_id_chats_id_fk" FOREIGN KEY ("chat_id") REFERENCES "public"."chats"("id") ON DELETE cascade ON UPDATE no action;