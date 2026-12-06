CREATE TYPE "SyllabusNodeKind" AS ENUM ('UNIT', 'CHAPTER', 'TOPIC', 'SUBTOPIC');
CREATE TYPE "SyllabusNodeLifecycle" AS ENUM ('ACTIVE', 'SUPERSEDED', 'ORPHANED');
CREATE TYPE "PrerequisiteStrength" AS ENUM ('REQUIRED', 'RECOMMENDED', 'EXTENDS');
CREATE TYPE "LearningEventType" AS ENUM ('TOPIC_OPEN', 'LESSON_COMPLETE', 'QUIZ_GENERATE', 'QUIZ_ATTEMPT', 'ANSWER_EVAL', 'ASSIGNMENT_SUBMIT', 'TOPIC_REVISIT', 'REMEDIATION_COMPLETE', 'AI_TUTOR_QUESTION', 'RECOMMENDATION_SKIP', 'RESOURCE_REQUEST', 'DIAGNOSTIC_STARTED');
CREATE TYPE "ConceptMasteryStatus" AS ENUM ('NOT_ASSESSED', 'NOT_STARTED', 'IN_PROGRESS', 'NEEDS_IMPROVEMENT', 'DEVELOPING', 'MASTERED');
CREATE TYPE "LearningResourceKind" AS ENUM ('NOTE', 'VIDEO', 'EXAMPLE', 'PRACTICE', 'AI_EXPLANATION');
CREATE TYPE "DiagnosticKind" AS ENUM ('COLD_START', 'STALE_REFRESH');

CREATE TABLE "syllabus_versions" (
  "id" TEXT NOT NULL,
  "courseId" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "sourceDocHash" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "supersededAt" TIMESTAMP(3),
  CONSTRAINT "syllabus_versions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "syllabus_nodes" (
  "id" TEXT NOT NULL,
  "versionId" TEXT NOT NULL,
  "parentId" TEXT,
  "legacyTopicId" TEXT,
  "kind" "SyllabusNodeKind" NOT NULL,
  "title" TEXT NOT NULL,
  "orderIndex" INTEGER NOT NULL,
  "stableKey" TEXT NOT NULL,
  "metadata" JSONB,
  "lifecycle" "SyllabusNodeLifecycle" NOT NULL DEFAULT 'ACTIVE',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "syllabus_nodes_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "concept_prerequisites" (
  "id" TEXT NOT NULL,
  "sourceNodeId" TEXT NOT NULL,
  "targetNodeId" TEXT NOT NULL,
  "type" "PrerequisiteStrength" NOT NULL DEFAULT 'REQUIRED',
  "strength" DOUBLE PRECISION NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "concept_prerequisites_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "learning_events" (
  "id" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "studentId" TEXT NOT NULL,
  "courseId" TEXT NOT NULL,
  "nodeId" TEXT,
  "type" "LearningEventType" NOT NULL,
  "payload" JSONB NOT NULL,
  "occurredAt" TIMESTAMP(3) NOT NULL,
  "processedAt" TIMESTAMP(3),
  "replayCount" INTEGER NOT NULL DEFAULT 0,
  "lastError" TEXT,
  "nextRetryAt" TIMESTAMP(3),
  "deadLetteredAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "learning_events_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "student_concept_states" (
  "id" TEXT NOT NULL,
  "studentId" TEXT NOT NULL,
  "nodeId" TEXT NOT NULL,
  "mastery" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "confidence" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "status" "ConceptMasteryStatus" NOT NULL DEFAULT 'NOT_ASSESSED',
  "evidenceCount" INTEGER NOT NULL DEFAULT 0,
  "lastActivityAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "student_concept_states_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "question_concept_maps" (
  "id" TEXT NOT NULL,
  "questionId" TEXT NOT NULL,
  "conceptId" TEXT NOT NULL,
  "weight" DOUBLE PRECISION NOT NULL DEFAULT 1,
  "difficulty" DOUBLE PRECISION NOT NULL,
  CONSTRAINT "question_concept_maps_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "recommendation_logs" (
  "id" TEXT NOT NULL,
  "studentId" TEXT NOT NULL,
  "courseId" TEXT NOT NULL,
  "reasonCode" TEXT NOT NULL,
  "targetNodeId" TEXT NOT NULL,
  "prerequisiteChain" JSONB,
  "payload" JSONB NOT NULL,
  "explanation" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "recommendation_logs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "learning_resources" (
  "id" TEXT NOT NULL,
  "nodeId" TEXT NOT NULL,
  "kind" "LearningResourceKind" NOT NULL,
  "title" TEXT NOT NULL,
  "url" TEXT,
  "contentRef" TEXT,
  "safeUrl" BOOLEAN NOT NULL DEFAULT true,
  "version" INTEGER NOT NULL DEFAULT 1,
  "supersededAt" TIMESTAMP(3),
  "orderIndex" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "learning_resources_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "learning_resource_revisions" (
  "id" TEXT NOT NULL,
  "resourceId" TEXT NOT NULL,
  "revision" INTEGER NOT NULL,
  "title" TEXT NOT NULL,
  "url" TEXT,
  "contentRef" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "learning_resource_revisions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "diagnostic_assessments" (
  "id" TEXT NOT NULL,
  "studentId" TEXT NOT NULL,
  "courseId" TEXT NOT NULL,
  "kind" "DiagnosticKind" NOT NULL,
  "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMP(3),
  "coverageJson" JSONB NOT NULL,
  CONSTRAINT "diagnostic_assessments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ai_tutor_sessions" (
  "id" TEXT NOT NULL,
  "studentId" TEXT NOT NULL,
  "nodeId" TEXT NOT NULL,
  "messagesJson" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "closedAt" TIMESTAMP(3),
  CONSTRAINT "ai_tutor_sessions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "syllabus_versions_courseId_version_key" ON "syllabus_versions"("courseId", "version");
CREATE INDEX "syllabus_versions_courseId_createdAt_idx" ON "syllabus_versions"("courseId", "createdAt");
CREATE UNIQUE INDEX "syllabus_nodes_versionId_stableKey_key" ON "syllabus_nodes"("versionId", "stableKey");
CREATE INDEX "syllabus_nodes_versionId_lifecycle_orderIndex_idx" ON "syllabus_nodes"("versionId", "lifecycle", "orderIndex");
CREATE INDEX "syllabus_nodes_parentId_idx" ON "syllabus_nodes"("parentId");
CREATE INDEX "syllabus_nodes_versionId_legacyTopicId_idx" ON "syllabus_nodes"("versionId", "legacyTopicId");
CREATE UNIQUE INDEX "concept_prerequisites_sourceNodeId_targetNodeId_key" ON "concept_prerequisites"("sourceNodeId", "targetNodeId");
CREATE INDEX "concept_prerequisites_targetNodeId_idx" ON "concept_prerequisites"("targetNodeId");
CREATE UNIQUE INDEX "learning_events_idempotencyKey_key" ON "learning_events"("idempotencyKey");
CREATE INDEX "learning_events_studentId_occurredAt_idx" ON "learning_events"("studentId", "occurredAt");
CREATE INDEX "learning_events_processedAt_nextRetryAt_idx" ON "learning_events"("processedAt", "nextRetryAt");
CREATE INDEX "learning_events_deadLetteredAt_replayCount_idx" ON "learning_events"("deadLetteredAt", "replayCount");
CREATE UNIQUE INDEX "student_concept_states_studentId_nodeId_key" ON "student_concept_states"("studentId", "nodeId");
CREATE INDEX "student_concept_states_studentId_status_updatedAt_idx" ON "student_concept_states"("studentId", "status", "updatedAt");
CREATE INDEX "student_concept_states_nodeId_mastery_idx" ON "student_concept_states"("nodeId", "mastery");
CREATE UNIQUE INDEX "question_concept_maps_questionId_conceptId_key" ON "question_concept_maps"("questionId", "conceptId");
CREATE INDEX "question_concept_maps_conceptId_idx" ON "question_concept_maps"("conceptId");
CREATE INDEX "learning_resource_revisions_resourceId_createdAt_idx" ON "learning_resource_revisions"("resourceId", "createdAt");
CREATE UNIQUE INDEX "learning_resource_revisions_resourceId_revision_key" ON "learning_resource_revisions"("resourceId", "revision");
CREATE INDEX "recommendation_logs_studentId_courseId_createdAt_idx" ON "recommendation_logs"("studentId", "courseId", "createdAt");
CREATE INDEX "recommendation_logs_targetNodeId_idx" ON "recommendation_logs"("targetNodeId");
CREATE INDEX "learning_resources_nodeId_kind_orderIndex_idx" ON "learning_resources"("nodeId", "kind", "orderIndex");
CREATE INDEX "diagnostic_assessments_studentId_courseId_generatedAt_idx" ON "diagnostic_assessments"("studentId", "courseId", "generatedAt");
CREATE INDEX "ai_tutor_sessions_studentId_nodeId_createdAt_idx" ON "ai_tutor_sessions"("studentId", "nodeId", "createdAt");

ALTER TABLE "syllabus_versions" ADD CONSTRAINT "syllabus_versions_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "syllabus_nodes" ADD CONSTRAINT "syllabus_nodes_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "syllabus_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "syllabus_nodes" ADD CONSTRAINT "syllabus_nodes_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "syllabus_nodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "concept_prerequisites" ADD CONSTRAINT "concept_prerequisites_sourceNodeId_fkey" FOREIGN KEY ("sourceNodeId") REFERENCES "syllabus_nodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "concept_prerequisites" ADD CONSTRAINT "concept_prerequisites_targetNodeId_fkey" FOREIGN KEY ("targetNodeId") REFERENCES "syllabus_nodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "learning_events" ADD CONSTRAINT "learning_events_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "learning_events" ADD CONSTRAINT "learning_events_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "learning_events" ADD CONSTRAINT "learning_events_nodeId_fkey" FOREIGN KEY ("nodeId") REFERENCES "syllabus_nodes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "student_concept_states" ADD CONSTRAINT "student_concept_states_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "student_concept_states" ADD CONSTRAINT "student_concept_states_nodeId_fkey" FOREIGN KEY ("nodeId") REFERENCES "syllabus_nodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "question_concept_maps" ADD CONSTRAINT "question_concept_maps_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "questions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "question_concept_maps" ADD CONSTRAINT "question_concept_maps_conceptId_fkey" FOREIGN KEY ("conceptId") REFERENCES "concepts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "recommendation_logs" ADD CONSTRAINT "recommendation_logs_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "recommendation_logs" ADD CONSTRAINT "recommendation_logs_targetNodeId_fkey" FOREIGN KEY ("targetNodeId") REFERENCES "syllabus_nodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "recommendation_logs" ADD CONSTRAINT "recommendation_logs_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "learning_resources" ADD CONSTRAINT "learning_resources_nodeId_fkey" FOREIGN KEY ("nodeId") REFERENCES "syllabus_nodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "diagnostic_assessments" ADD CONSTRAINT "diagnostic_assessments_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "diagnostic_assessments" ADD CONSTRAINT "diagnostic_assessments_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "learning_resource_revisions" ADD CONSTRAINT "learning_resource_revisions_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES "learning_resources"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ai_tutor_sessions" ADD CONSTRAINT "ai_tutor_sessions_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ai_tutor_sessions" ADD CONSTRAINT "ai_tutor_sessions_nodeId_fkey" FOREIGN KEY ("nodeId") REFERENCES "syllabus_nodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
