-- Lazy summaries: when the one summary call for a version was claimed.
ALTER TABLE "Document" ADD COLUMN "insightsAt" TIMESTAMP(3);
