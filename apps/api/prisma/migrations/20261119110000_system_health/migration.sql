-- CreateTable
CREATE TABLE "system_issues" (
    "id" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "route" TEXT,
    "severity" TEXT NOT NULL DEFAULT 'medium',
    "status" TEXT NOT NULL DEFAULT 'new',
    "occurrences" INTEGER NOT NULL DEFAULT 1,
    "usersAffected" INTEGER NOT NULL DEFAULT 0,
    "first_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "release" TEXT,
    "sample_stack" TEXT,
    "sample_context" JSONB,
    "regressed" BOOLEAN NOT NULL DEFAULT false,
    "status_note" TEXT,
    "status_by_id" TEXT,
    "status_at" TIMESTAMP(3),
    "alerted_at" TIMESTAMP(3),
    "ai_summary" TEXT,
    "ai_cause" TEXT,
    "ai_suggestion" TEXT,
    "ai_impact" TEXT,
    "ai_files" JSONB,
    "ai_severity" TEXT,
    "ai_confidence" TEXT,
    "ai_analyzed_at" TIMESTAMP(3),
    "ai_analyzed_count" INTEGER NOT NULL DEFAULT 0,
    "ai_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "system_issues_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "system_issue_events" (
    "id" TEXT NOT NULL,
    "issue_id" TEXT NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "user_id" TEXT,
    "role_name" TEXT,
    "page" TEXT,
    "release" TEXT,
    "request_id" TEXT,
    "status_code" INTEGER,
    "duration_ms" INTEGER,
    "message" TEXT NOT NULL,
    "stack" TEXT,
    "context" JSONB,

    CONSTRAINT "system_issue_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "system_check_runs" (
    "id" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "duration_ms" INTEGER NOT NULL,
    "ok" BOOLEAN NOT NULL,
    "release" TEXT,
    "results" JSONB NOT NULL,

    CONSTRAINT "system_check_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "system_route_stats" (
    "id" TEXT NOT NULL,
    "hour" TIMESTAMP(3) NOT NULL,
    "route" TEXT NOT NULL,
    "calls" INTEGER NOT NULL DEFAULT 0,
    "errors" INTEGER NOT NULL DEFAULT 0,
    "slow" INTEGER NOT NULL DEFAULT 0,
    "total_ms" BIGINT NOT NULL DEFAULT 0,
    "max_ms" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "system_route_stats_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assistant_interactions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT,
    "role_name" TEXT,
    "question" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "reason" TEXT,
    "flagged" BOOLEAN NOT NULL DEFAULT false,
    "review" TEXT NOT NULL DEFAULT 'none',
    "review_note" TEXT,
    "review_by_id" TEXT,
    "review_at" TIMESTAMP(3),
    "trace" JSONB,
    "steps" INTEGER NOT NULL DEFAULT 0,
    "turns" INTEGER NOT NULL DEFAULT 1,
    "duration_ms" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assistant_interactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "entity_aliases" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "alias" TEXT NOT NULL,
    "target_id" TEXT NOT NULL,
    "target_label" TEXT NOT NULL,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "entity_aliases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "system_health_state" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "system_health_state_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "system_issues_fingerprint_key" ON "system_issues"("fingerprint");

-- CreateIndex
CREATE INDEX "system_issues_status_last_seen_at_idx" ON "system_issues"("status", "last_seen_at");

-- CreateIndex
CREATE INDEX "system_issues_source_idx" ON "system_issues"("source");

-- CreateIndex
CREATE INDEX "system_issue_events_issue_id_occurred_at_idx" ON "system_issue_events"("issue_id", "occurred_at");

-- CreateIndex
CREATE INDEX "system_issue_events_occurred_at_idx" ON "system_issue_events"("occurred_at");

-- CreateIndex
CREATE INDEX "system_check_runs_started_at_idx" ON "system_check_runs"("started_at");

-- CreateIndex
CREATE INDEX "system_route_stats_hour_idx" ON "system_route_stats"("hour");

-- CreateIndex
CREATE UNIQUE INDEX "system_route_stats_hour_route_key" ON "system_route_stats"("hour", "route");

-- CreateIndex
CREATE INDEX "assistant_interactions_created_at_idx" ON "assistant_interactions"("created_at");

-- CreateIndex
CREATE INDEX "assistant_interactions_flagged_review_created_at_idx" ON "assistant_interactions"("flagged", "review", "created_at");

-- CreateIndex
CREATE INDEX "assistant_interactions_outcome_created_at_idx" ON "assistant_interactions"("outcome", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "entity_aliases_kind_alias_key" ON "entity_aliases"("kind", "alias");

-- AddForeignKey
ALTER TABLE "system_issue_events" ADD CONSTRAINT "system_issue_events_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "system_issues"("id") ON DELETE CASCADE ON UPDATE CASCADE;
