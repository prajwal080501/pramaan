-- Clients: a table of the user's clients, Space.clientId in place of the free-text clientName.
-- Existing client names are converted: one Client per (user, name ignoring case and spaces).

-- CreateTable
CREATE TABLE "Client" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'individual',
    "name" TEXT NOT NULL,
    "contactPerson" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "address" TEXT,
    "taxId" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Client_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "Space" ADD COLUMN "clientId" TEXT;

-- Backfill: one client per distinct (user, normalised name); keeps the first spelling seen.
INSERT INTO "Client" ("id", "userId", "name", "updatedAt")
SELECT 'c' || substr(md5(random()::text || clock_timestamp()::text || "userId" || norm), 1, 24),
       "userId", name, CURRENT_TIMESTAMP
FROM (
    SELECT DISTINCT ON ("userId", lower(btrim("clientName")))
           "userId", btrim("clientName") AS name, lower(btrim("clientName")) AS norm
    FROM "Space"
    WHERE "clientName" IS NOT NULL AND btrim("clientName") <> ''
    ORDER BY "userId", lower(btrim("clientName")), "createdAt"
) AS distinct_clients;

UPDATE "Space" s
SET "clientId" = c."id"
FROM "Client" c
WHERE c."userId" = s."userId"
  AND s."clientName" IS NOT NULL
  AND lower(btrim(s."clientName")) = lower(c."name");

ALTER TABLE "Space" DROP COLUMN "clientName";

-- CreateIndex
CREATE INDEX "Client_userId_name_idx" ON "Client"("userId", "name");
CREATE INDEX "Space_clientId_idx" ON "Space"("clientId");

-- AddForeignKey
ALTER TABLE "Client" ADD CONSTRAINT "Client_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Space" ADD CONSTRAINT "Space_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;
