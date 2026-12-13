-- Matter details on spaces, user reminder settings, and the Party / Reminder / ReminderAlert / Task tables.

-- AlterTable
ALTER TABLE "User" ADD COLUMN "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
ADD COLUMN "emailReminders" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "Space" ADD COLUMN "matterNumber" TEXT,
ADD COLUMN "clientName" TEXT,
ADD COLUMN "practiceArea" TEXT,
ADD COLUMN "status" TEXT NOT NULL DEFAULT 'open',
ADD COLUMN "openedAt" TIMESTAMP(3),
ADD COLUMN "description" TEXT,
ADD COLUMN "court" TEXT,
ADD COLUMN "caseNumber" TEXT,
ADD COLUMN "judge" TEXT;

-- CreateTable
CREATE TABLE "Party" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "organisation" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "address" TEXT,
    "notes" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "sourceDocumentId" TEXT,
    "sourcePage" INTEGER,
    "sourceQuote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Party_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Reminder" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "notes" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'deadline',
    "dueAt" TIMESTAMP(3) NOT NULL,
    "allDay" BOOLEAN NOT NULL DEFAULT false,
    "alertOffsets" INTEGER[] DEFAULT ARRAY[1440, 0]::INTEGER[],
    "status" TEXT NOT NULL DEFAULT 'open',
    "completedAt" TIMESTAMP(3),
    "sourceDocumentId" TEXT,
    "sourcePage" INTEGER,
    "sourceQuote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Reminder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReminderAlert" (
    "id" TEXT NOT NULL,
    "reminderId" TEXT NOT NULL,
    "sendAt" TIMESTAMP(3) NOT NULL,
    "sentAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,

    CONSTRAINT "ReminderAlert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Task" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "done" BOOLEAN NOT NULL DEFAULT false,
    "doneAt" TIMESTAMP(3),
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Task_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Party_spaceId_status_idx" ON "Party"("spaceId", "status");
CREATE INDEX "Party_sourceDocumentId_idx" ON "Party"("sourceDocumentId");
CREATE INDEX "Reminder_spaceId_status_dueAt_idx" ON "Reminder"("spaceId", "status", "dueAt");
CREATE INDEX "Reminder_sourceDocumentId_idx" ON "Reminder"("sourceDocumentId");
CREATE UNIQUE INDEX "ReminderAlert_reminderId_sendAt_key" ON "ReminderAlert"("reminderId", "sendAt");
CREATE INDEX "ReminderAlert_sentAt_sendAt_idx" ON "ReminderAlert"("sentAt", "sendAt");
CREATE INDEX "Task_spaceId_position_idx" ON "Task"("spaceId", "position");

-- AddForeignKey
ALTER TABLE "Party" ADD CONSTRAINT "Party_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "Space"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Reminder" ADD CONSTRAINT "Reminder_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "Space"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReminderAlert" ADD CONSTRAINT "ReminderAlert_reminderId_fkey" FOREIGN KEY ("reminderId") REFERENCES "Reminder"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Task" ADD CONSTRAINT "Task_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "Space"("id") ON DELETE CASCADE ON UPDATE CASCADE;
