-- AlterTable
ALTER TABLE "Reminder" ADD COLUMN     "outcome" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "lastBriefOn" TEXT,
ADD COLUMN     "morningBrief" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "DiaryNote" (
    "id" TEXT NOT NULL,
    "firmId" TEXT NOT NULL,
    "authorId" TEXT,
    "date" TIMESTAMP(3) NOT NULL,
    "spaceId" TEXT,
    "reminderId" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'note',
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DiaryNote_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DiaryNote_firmId_date_idx" ON "DiaryNote"("firmId", "date");

-- CreateIndex
CREATE INDEX "DiaryNote_spaceId_date_idx" ON "DiaryNote"("spaceId", "date");

-- CreateIndex
CREATE INDEX "DiaryNote_reminderId_idx" ON "DiaryNote"("reminderId");

-- AddForeignKey
ALTER TABLE "DiaryNote" ADD CONSTRAINT "DiaryNote_firmId_fkey" FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiaryNote" ADD CONSTRAINT "DiaryNote_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiaryNote" ADD CONSTRAINT "DiaryNote_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "Space"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiaryNote" ADD CONSTRAINT "DiaryNote_reminderId_fkey" FOREIGN KEY ("reminderId") REFERENCES "Reminder"("id") ON DELETE SET NULL ON UPDATE CASCADE;

