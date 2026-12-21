-- Only store bounded, normalized images separately from ordinary conversation reads.
CREATE TABLE "conversation_image" (
  "conversationId" TEXT NOT NULL,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('avatar', 'banner')),
  "bytes" BYTEA NOT NULL CHECK (octet_length("bytes") BETWEEN 12 AND 262144),
  CONSTRAINT "conversation_image_pkey" PRIMARY KEY ("conversationId", "kind")
);
ALTER TABLE "conversation_image" ADD CONSTRAINT "conversation_image_conversationId_fkey"
  FOREIGN KEY ("conversationId") REFERENCES "conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
