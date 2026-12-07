-- A1: legacy index name cleanup
--
-- Migration 20261106043000 created the unique index
--   prerequisite_proposals_syllabusId_targetTopicId_requiredTopicId_key   (67 characters)
-- PostgreSQL truncates identifiers to 63 characters, so the database actually holds
--   prerequisite_proposals_syllabusId_targetTopicId_requiredTopicId
-- while schema.prisma (the @@unique on syllabusId, targetTopicId, requiredTopicId) expects
-- the 63-character Prisma name
--   prerequisite_proposals_syllabusId_targetTopicId_requiredTop_key
-- prisma migrate diff (migrations to schema datamodel) reported exactly this one RenameIndex.
-- Only this index is touched. IF EXISTS makes it a no-op where the index was already renamed.
ALTER INDEX IF EXISTS "prerequisite_proposals_syllabusId_targetTopicId_requiredTopicId"
  RENAME TO "prerequisite_proposals_syllabusId_targetTopicId_requiredTop_key";
