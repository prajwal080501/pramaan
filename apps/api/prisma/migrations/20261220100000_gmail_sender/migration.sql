-- Gmail accounts connected for sending invitations (gmail.send scope only).
CREATE TABLE "GmailSender" (
    "userId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "refreshTokenEnc" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GmailSender_pkey" PRIMARY KEY ("userId")
);

ALTER TABLE "GmailSender" ADD CONSTRAINT "GmailSender_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
