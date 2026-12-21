-- Fixed reasons and one report per account/game. No copied URL, message or credential.
CREATE TYPE "CommunityGameReportReason" AS ENUM ('phishing', 'unsafe_content', 'spam', 'broken_link', 'other');

CREATE TABLE "community_game_report" (
  "gameId" TEXT NOT NULL,
  "reporterId" TEXT NOT NULL,
  "reason" "CommunityGameReportReason" NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "community_game_report_pkey" PRIMARY KEY ("gameId", "reporterId")
);

ALTER TABLE "community_game_report" ADD CONSTRAINT "community_game_report_gameId_fkey"
  FOREIGN KEY ("gameId") REFERENCES "community_game"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "community_game_report" ADD CONSTRAINT "community_game_report_reporterId_fkey"
  FOREIGN KEY ("reporterId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "community_game_report_reporterId_idx" ON "community_game_report"("reporterId");
