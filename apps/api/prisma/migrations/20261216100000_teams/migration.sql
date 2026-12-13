-- Firms and teams. Every existing user gets a firm of their own (id "firm_" || userId) and is its
-- admin; matters, clients and billing move from the user to that firm.

-- CreateTable
CREATE TABLE "Firm" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Firm_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Membership" (
    "id" TEXT NOT NULL,
    "firmId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Membership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Invitation" (
    "id" TEXT NOT NULL,
    "firmId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "invitedById" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Invitation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SpaceMember" (
    "spaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "SpaceMember_pkey" PRIMARY KEY ("spaceId","userId")
);

-- Backfill: one firm per user, named after the billing profile's firm name if there is one.
ALTER TABLE "User" ADD COLUMN "lastFirmId" TEXT;

INSERT INTO "Firm" ("id", "name", "createdAt")
SELECT 'firm_' || u."id",
       COALESCE(NULLIF(TRIM(bp."firmName"), ''), NULLIF(TRIM(u."name"), ''), u."email"),
       u."createdAt"
FROM "User" u
LEFT JOIN "BillingProfile" bp ON bp."userId" = u."id";

INSERT INTO "Membership" ("id", "firmId", "userId", "role", "createdAt")
SELECT 'mem_' || u."id", 'firm_' || u."id", u."id", 'admin', u."createdAt" FROM "User" u;

UPDATE "User" SET "lastFirmId" = 'firm_' || "id";

-- Matters and clients: add firmId, fill it from the owner, keep userId as "created by".
ALTER TABLE "Space" ADD COLUMN "firmId" TEXT,
ADD COLUMN "restricted" BOOLEAN NOT NULL DEFAULT false;
UPDATE "Space" SET "firmId" = 'firm_' || "userId";
ALTER TABLE "Space" ALTER COLUMN "firmId" SET NOT NULL,
ALTER COLUMN "userId" DROP NOT NULL;

ALTER TABLE "Client" ADD COLUMN "firmId" TEXT;
UPDATE "Client" SET "firmId" = 'firm_' || "userId";
ALTER TABLE "Client" ALTER COLUMN "firmId" SET NOT NULL,
ALTER COLUMN "userId" DROP NOT NULL;

-- Billing moves to the firm.
ALTER TABLE "BillingProfile" ADD COLUMN "firmId" TEXT;
UPDATE "BillingProfile" SET "firmId" = 'firm_' || "userId";
ALTER TABLE "BillingProfile" ALTER COLUMN "firmId" SET NOT NULL;

ALTER TABLE "InvoiceCounter" ADD COLUMN "firmId" TEXT;
UPDATE "InvoiceCounter" SET "firmId" = 'firm_' || "userId";
ALTER TABLE "InvoiceCounter" ALTER COLUMN "firmId" SET NOT NULL;

ALTER TABLE "Invoice" ADD COLUMN "firmId" TEXT;
UPDATE "Invoice" SET "firmId" = 'firm_' || "userId";
ALTER TABLE "Invoice" ALTER COLUMN "firmId" SET NOT NULL;

ALTER TABLE "Payment" ADD COLUMN "firmId" TEXT;
UPDATE "Payment" SET "firmId" = 'firm_' || "userId";
ALTER TABLE "Payment" ALTER COLUMN "firmId" SET NOT NULL;

-- Per-person fields, filled with the matter's owner.
ALTER TABLE "ChatMessage" ADD COLUMN "userId" TEXT;
UPDATE "ChatMessage" m SET "userId" = s."userId" FROM "Space" s WHERE s."id" = m."spaceId";

ALTER TABLE "Reminder" ADD COLUMN "assigneeId" TEXT;
UPDATE "Reminder" r SET "assigneeId" = s."userId" FROM "Space" s WHERE s."id" = r."spaceId";

ALTER TABLE "TimeEntry" ADD COLUMN "userId" TEXT;
UPDATE "TimeEntry" t SET "userId" = s."userId" FROM "Space" s WHERE s."id" = t."spaceId";

-- Drop the old per-user billing keys.
ALTER TABLE "BillingProfile" DROP CONSTRAINT "BillingProfile_userId_fkey";
ALTER TABLE "Client" DROP CONSTRAINT "Client_userId_fkey";
ALTER TABLE "Invoice" DROP CONSTRAINT "Invoice_userId_fkey";
ALTER TABLE "InvoiceCounter" DROP CONSTRAINT "InvoiceCounter_userId_fkey";
ALTER TABLE "Payment" DROP CONSTRAINT "Payment_userId_fkey";
ALTER TABLE "Space" DROP CONSTRAINT "Space_userId_fkey";

DROP INDEX "BillingProfile_userId_key";
DROP INDEX "Client_userId_name_idx";
DROP INDEX "Invoice_userId_number_key";
DROP INDEX "Invoice_userId_status_dueDate_idx";
DROP INDEX "Payment_userId_date_idx";

ALTER TABLE "BillingProfile" DROP COLUMN "userId";
ALTER TABLE "Invoice" DROP COLUMN "userId";
ALTER TABLE "Payment" DROP COLUMN "userId";
ALTER TABLE "InvoiceCounter" DROP CONSTRAINT "InvoiceCounter_pkey",
DROP COLUMN "userId",
ADD CONSTRAINT "InvoiceCounter_pkey" PRIMARY KEY ("firmId", "fy");

-- CreateIndex
CREATE INDEX "Membership_userId_idx" ON "Membership"("userId");
CREATE UNIQUE INDEX "Membership_firmId_userId_key" ON "Membership"("firmId", "userId");
CREATE UNIQUE INDEX "Invitation_tokenHash_key" ON "Invitation"("tokenHash");
CREATE INDEX "Invitation_firmId_email_idx" ON "Invitation"("firmId", "email");
CREATE INDEX "SpaceMember_userId_idx" ON "SpaceMember"("userId");
CREATE UNIQUE INDEX "BillingProfile_firmId_key" ON "BillingProfile"("firmId");
CREATE INDEX "ChatMessage_spaceId_userId_createdAt_idx" ON "ChatMessage"("spaceId", "userId", "createdAt");
CREATE INDEX "Client_firmId_name_idx" ON "Client"("firmId", "name");
CREATE INDEX "Invoice_firmId_status_dueDate_idx" ON "Invoice"("firmId", "status", "dueDate");
CREATE UNIQUE INDEX "Invoice_firmId_number_key" ON "Invoice"("firmId", "number");
CREATE INDEX "Payment_firmId_date_idx" ON "Payment"("firmId", "date");
CREATE INDEX "Reminder_assigneeId_idx" ON "Reminder"("assigneeId");
CREATE INDEX "Space_firmId_idx" ON "Space"("firmId");

-- AddForeignKey
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_firmId_fkey" FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_firmId_fkey" FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_invitedById_fkey" FOREIGN KEY ("invitedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Client" ADD CONSTRAINT "Client_firmId_fkey" FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Client" ADD CONSTRAINT "Client_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Space" ADD CONSTRAINT "Space_firmId_fkey" FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Space" ADD CONSTRAINT "Space_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SpaceMember" ADD CONSTRAINT "SpaceMember_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "Space"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SpaceMember" ADD CONSTRAINT "SpaceMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Reminder" ADD CONSTRAINT "Reminder_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "BillingProfile" ADD CONSTRAINT "BillingProfile_firmId_fkey" FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "InvoiceCounter" ADD CONSTRAINT "InvoiceCounter_firmId_fkey" FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_firmId_fkey" FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_firmId_fkey" FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE;
