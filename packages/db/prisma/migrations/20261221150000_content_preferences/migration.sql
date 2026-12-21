-- Private, opt-in presentation controls, not audience grants.
CREATE TABLE "content_preference" (
  "userId" TEXT NOT NULL,
  "display" TEXT NOT NULL DEFAULT 'blur' CHECK ("display" IN ('blur', 'hide')),
  "recommendations" TEXT NOT NULL DEFAULT 'less' CHECK ("recommendations" IN ('less', 'standard')),
  CONSTRAINT "content_preference_pkey" PRIMARY KEY ("userId")
);
ALTER TABLE "content_preference" ADD CONSTRAINT "content_preference_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
