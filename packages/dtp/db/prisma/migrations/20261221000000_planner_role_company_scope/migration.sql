-- 1) PLANNER 역할 추가
ALTER TYPE "DtpRole" ADD VALUE 'PLANNER';

-- 2) 스코프 XOR → 스코프 "최대 1개" (둘 다 NULL = 회사 스코프)
ALTER TABLE "dtp_role_assignment" DROP CONSTRAINT "chk_scope_xor";
ALTER TABLE "dtp_role_assignment" ADD CONSTRAINT "chk_scope_xor"
  CHECK (num_nonnulls(title_uid, edition_uid) <= 1);
