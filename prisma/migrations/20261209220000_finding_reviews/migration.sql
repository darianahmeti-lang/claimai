-- CreateTable
CREATE TABLE "FindingReview" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "claimId" TEXT NOT NULL,
    "aiRunId" TEXT NOT NULL,
    "findingIndex" INTEGER NOT NULL,
    "code" TEXT,
    "decision" TEXT NOT NULL,
    "reason" TEXT,
    "reviewerId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FindingReview_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FindingReview_tenantId_code_idx" ON "FindingReview"("tenantId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "FindingReview_aiRunId_findingIndex_key" ON "FindingReview"("aiRunId", "findingIndex");

-- AddForeignKey
ALTER TABLE "FindingReview" ADD CONSTRAINT "FindingReview_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FindingReview" ADD CONSTRAINT "FindingReview_claimId_fkey" FOREIGN KEY ("claimId") REFERENCES "Claim"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FindingReview" ADD CONSTRAINT "FindingReview_aiRunId_fkey" FOREIGN KEY ("aiRunId") REFERENCES "AIRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FindingReview" ADD CONSTRAINT "FindingReview_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

