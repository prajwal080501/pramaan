-- Answer cache: repeated standalone questions over the same passages reuse the saved answer.
ALTER TABLE "ChatMessage" ADD COLUMN "cacheKey" TEXT;

CREATE INDEX "ChatMessage_spaceId_cacheKey_idx" ON "ChatMessage"("spaceId", "cacheKey");
