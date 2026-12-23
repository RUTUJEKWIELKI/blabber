-- A transport fence only: no keys, envelopes, backfill, public activation or
-- claim that plaintext-era conversations have become end-to-end encrypted.
BEGIN;
ALTER TABLE "conversation" ADD COLUMN "plaintextWritesClosed" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "live_room" ADD COLUMN "plaintextWritesClosed" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "bot_conversation" ADD COLUMN "plaintextWritesClosed" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "conversation" ADD CONSTRAINT "conversation_write_fence_private" CHECK (NOT ("plaintextWritesClosed" AND "isPublic"));
ALTER TABLE "live_room" ADD CONSTRAINT "live_room_write_fence_private" CHECK (NOT ("plaintextWritesClosed" AND "isPublic"));

-- Do not coerce pre-existing messages to a new security model. A future
-- transport must start a fresh generation if the old one contains history,
-- including pending scheduled messages. A locked row cannot be reopened.
CREATE FUNCTION incommon_close_legacy_writes() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."plaintextWritesClosed" AND NOT NEW."plaintextWritesClosed" THEN
    RAISE EXCEPTION 'LEGACY_WRITES_CANNOT_REOPEN' USING ERRCODE = '23514';
  END IF;
  IF OLD."plaintextWritesClosed" OR NOT NEW."plaintextWritesClosed" THEN RETURN NEW; END IF;
  -- Child inserts lock this same parent before writing. READ COMMITTED gives
  -- the volatile trigger a fresh snapshot after waiting for a previous writer.
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'LEGACY_CLOSURE_REQUIRES_READ_COMMITTED' USING ERRCODE = '25000';
  END IF;
  IF TG_TABLE_NAME = 'conversation' THEN
    IF EXISTS (SELECT 1 FROM "message" WHERE "conversationId" = OLD.id) OR
       EXISTS (SELECT 1 FROM "message_meta" WHERE "conversationId" = OLD.id) OR
       EXISTS (SELECT 1 FROM "channel_comment" WHERE "conversationId" = OLD.id) THEN
      RAISE EXCEPTION 'LEGACY_HISTORY_REQUIRES_SEPARATE_THREAD' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'bot_conversation' THEN
    IF EXISTS (SELECT 1 FROM "bot_message" WHERE "conversationId" = OLD.id) THEN
      RAISE EXCEPTION 'LEGACY_HISTORY_REQUIRES_SEPARATE_THREAD' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'live_room' THEN
    IF EXISTS (SELECT 1 FROM "live_room_message" WHERE "roomId" = OLD.id) THEN
      RAISE EXCEPTION 'LEGACY_HISTORY_REQUIRES_SEPARATE_THREAD' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER conversation_close_legacy_writes BEFORE UPDATE OF "plaintextWritesClosed" ON "conversation"
FOR EACH ROW EXECUTE FUNCTION incommon_close_legacy_writes();
CREATE TRIGGER bot_close_legacy_writes BEFORE UPDATE OF "plaintextWritesClosed" ON "bot_conversation"
FOR EACH ROW EXECUTE FUNCTION incommon_close_legacy_writes();
CREATE TRIGGER room_close_legacy_writes BEFORE UPDATE OF "plaintextWritesClosed" ON "live_room"
FOR EACH ROW EXECUTE FUNCTION incommon_close_legacy_writes();

-- A database-level boundary covers old server processes, the story-to-DM
-- shortcut, bot REST/tRPC, forward/edit, scheduler and channel/live writers.
-- FOR NO KEY UPDATE conflicts with changing the fence; two senders do not
-- acquire shared locks and then deadlock while updating the last-message time.
CREATE FUNCTION incommon_require_legacy_writer() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE closed boolean;
BEGIN
  IF TG_TABLE_NAME = 'bot_message' THEN
    SELECT "plaintextWritesClosed" INTO closed FROM "bot_conversation" WHERE id = NEW."conversationId" FOR NO KEY UPDATE;
  ELSIF TG_TABLE_NAME = 'live_room_message' THEN
    SELECT "plaintextWritesClosed" INTO closed FROM "live_room" WHERE id = NEW."roomId" FOR NO KEY UPDATE;
  ELSE
    SELECT "plaintextWritesClosed" INTO closed FROM "conversation" WHERE id = NEW."conversationId" FOR NO KEY UPDATE;
  END IF;
  IF closed IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'LEGACY_PLAINTEXT_WRITE_UNAVAILABLE' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
-- Updates cannot move a row from elsewhere into a closed generation. Other
-- changes to existing rows (read counters, erasure, FK cleanup) need no lock:
-- closing with even one existing row is itself disallowed above.
CREATE TRIGGER message_legacy_write BEFORE INSERT OR UPDATE OF "conversationId" ON "message"
FOR EACH ROW EXECUTE FUNCTION incommon_require_legacy_writer();
CREATE TRIGGER message_meta_legacy_write BEFORE INSERT OR UPDATE OF "conversationId" ON "message_meta"
FOR EACH ROW EXECUTE FUNCTION incommon_require_legacy_writer();
CREATE TRIGGER channel_comment_legacy_write BEFORE INSERT OR UPDATE OF "conversationId" ON "channel_comment"
FOR EACH ROW EXECUTE FUNCTION incommon_require_legacy_writer();
CREATE TRIGGER bot_message_legacy_write BEFORE INSERT OR UPDATE OF "conversationId" ON "bot_message"
FOR EACH ROW EXECUTE FUNCTION incommon_require_legacy_writer();
CREATE TRIGGER live_room_message_legacy_write BEFORE INSERT OR UPDATE OF "roomId" ON "live_room_message"
FOR EACH ROW EXECUTE FUNCTION incommon_require_legacy_writer();
COMMIT;
