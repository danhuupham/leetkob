-- Non-reused per-claim lease token for worker job fencing across retries and re-judges.
ALTER TABLE judge_jobs ADD COLUMN lease_token TEXT;
