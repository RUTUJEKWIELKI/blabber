-- One attempted in-app acknowledgement per question, including after a reopen.
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'HELPFUL';

CREATE TABLE "ask_feedback_receipt" (
    "postId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ask_feedback_receipt_pkey" PRIMARY KEY ("postId")
);
ALTER TABLE "ask_feedback_receipt" ADD CONSTRAINT "ask_feedback_receipt_postId_fkey" FOREIGN KEY ("postId")
      REFERENCES "post"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A prior best answer is not fresh activity. Never notify retroactively.
INSERT INTO "ask_feedback_receipt" ("postId")
SELECT p."id" FROM "post" p
JOIN "post_meta_social" m ON m."postId" = p."id" AND m."authorId" = p."authorId"
WHERE p."parentId" IS NULL AND p."content" ~* '^#ask[[:space:]]+[^[:space:]]'
  AND m."bestReplyId" IS NOT NULL;
