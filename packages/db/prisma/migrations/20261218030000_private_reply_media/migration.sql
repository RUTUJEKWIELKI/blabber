-- Private reply images have no public object identity, and cannot outlive a post.
CREATE TABLE "private_reply_media" (
  "postId" TEXT NOT NULL,
  "sealed" BYTEA NOT NULL,
  CONSTRAINT "private_reply_media_pkey" PRIMARY KEY ("postId"),
  CONSTRAINT "private_reply_media_size" CHECK (octet_length("sealed") BETWEEN 32 AND 264192)
);
ALTER TABLE "private_reply_media" ADD CONSTRAINT "private_reply_media_postId_fkey"
  FOREIGN KEY ("postId") REFERENCES "post"("id") ON DELETE CASCADE ON UPDATE CASCADE;
