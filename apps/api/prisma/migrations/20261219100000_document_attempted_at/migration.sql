-- When processing of a document last started; lets the scheduled tick retry documents that
-- were cut off (serverless time limit) without retrying ones still running.
ALTER TABLE "Document" ADD COLUMN "attemptedAt" TIMESTAMP(3);
