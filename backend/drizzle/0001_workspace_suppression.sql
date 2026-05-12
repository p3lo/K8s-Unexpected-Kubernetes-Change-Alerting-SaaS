ALTER TABLE "workspaces" ADD COLUMN "denied_namespaces" text[] DEFAULT ARRAY[]::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "denied_kinds" text[] DEFAULT ARRAY[]::text[] NOT NULL;
