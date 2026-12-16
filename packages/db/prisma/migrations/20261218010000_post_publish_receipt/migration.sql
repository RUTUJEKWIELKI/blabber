CREATE TABLE "post_publish_receipt" (
    "authorId" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "postId" TEXT,
    CONSTRAINT "post_publish_receipt_pkey" PRIMARY KEY ("authorId", "keyHash")
);

CREATE UNIQUE INDEX "post_publish_receipt_postId_key" ON "post_publish_receipt"("postId");

ALTER TABLE "post_publish_receipt" ADD CONSTRAINT "post_publish_receipt_authorId_fkey"
    FOREIGN KEY ("authorId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "post_publish_receipt" ADD CONSTRAINT "post_publish_receipt_postId_fkey"
    FOREIGN KEY ("postId") REFERENCES "post"("id") ON DELETE SET NULL ON UPDATE CASCADE;
