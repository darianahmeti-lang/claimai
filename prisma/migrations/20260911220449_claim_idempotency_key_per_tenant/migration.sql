-- DropIndex
DROP INDEX "Claim_idempotencyKey_key";

-- CreateIndex
CREATE UNIQUE INDEX "Claim_tenantId_idempotencyKey_key" ON "Claim"("tenantId", "idempotencyKey");

