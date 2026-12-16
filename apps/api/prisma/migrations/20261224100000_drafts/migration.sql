-- Drafts (letters, emails, notes; written by people or their AI assistant) and the firm's
-- switch letting assistants create clients, matters and draft invoices. Additive only.

ALTER TABLE "Firm" ADD COLUMN "aiActions" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "Draft" (
    "id" TEXT NOT NULL,
    "firmId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "spaceId" TEXT,
    "clientId" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'email',
    "origin" TEXT NOT NULL DEFAULT 'user',
    "shared" BOOLEAN NOT NULL DEFAULT false,
    "grantId" TEXT,
    "assistant" TEXT,
    "title" TEXT NOT NULL,
    "to" TEXT[],
    "cc" TEXT[],
    "subject" TEXT,
    "body" TEXT NOT NULL,
    "attachments" JSONB NOT NULL DEFAULT '[]',
    "sourceDocumentIds" TEXT[],
    "status" TEXT NOT NULL DEFAULT 'draft',
    "sentAt" TIMESTAMP(3),
    "sentFrom" TEXT,
    "seenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Draft_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Draft_firmId_authorId_status_updatedAt_idx" ON "Draft"("firmId", "authorId", "status", "updatedAt");
CREATE INDEX "Draft_spaceId_shared_idx" ON "Draft"("spaceId", "shared");

ALTER TABLE "Draft" ADD CONSTRAINT "Draft_firmId_fkey" FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Draft" ADD CONSTRAINT "Draft_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Draft" ADD CONSTRAINT "Draft_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "Space"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Draft" ADD CONSTRAINT "Draft_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Draft" ADD CONSTRAINT "Draft_grantId_fkey" FOREIGN KEY ("grantId") REFERENCES "McpGrant"("id") ON DELETE SET NULL ON UPDATE CASCADE;
