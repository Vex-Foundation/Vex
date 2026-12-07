-- 189: a usage row may record an UNKNOWN cost.
--
-- `usage_log.cost` was NOT NULL because every backend so far (OpenRouter,
-- Vex Inference) priced every request. A model on an OpenAI-compatible
-- endpoint that the bundled price table does not know has no honest price:
-- recording 0 would claim the request was free, which is false money. Such a
-- row stores NULL instead.
--
-- Readers keep working unchanged: SUM() skips NULL, so totals are the sum of
-- the PRICED rows, and the repo counts the unpriced ones beside the total
-- (`db/repos/usage.ts`). Existing rows keep their recorded cost.
--
-- Idempotent: dropping a NOT NULL that is already gone is a no-op.

ALTER TABLE usage_log ALTER COLUMN cost DROP NOT NULL;
