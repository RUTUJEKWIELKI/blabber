-- No backfill: missing language is unknown, never inferred from the UI or profile.
ALTER TABLE "post_meta_social" ADD COLUMN "language" TEXT;

CREATE TABLE "feed_preference" (
    "userId" TEXT NOT NULL,
    "revision" TEXT NOT NULL,
    "languages" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "more" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "less" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    CONSTRAINT "feed_preference_pkey" PRIMARY KEY ("userId")
);

ALTER TABLE "feed_preference" ADD CONSTRAINT "feed_preference_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
