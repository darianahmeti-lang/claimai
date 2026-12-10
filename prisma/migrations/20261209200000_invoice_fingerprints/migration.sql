-- CreateTable
CREATE TABLE "InvoiceFingerprint" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "claimId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "strength" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InvoiceFingerprint_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "InvoiceFingerprint_tenantId_key_idx" ON "InvoiceFingerprint"("tenantId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "InvoiceFingerprint_documentId_key_key" ON "InvoiceFingerprint"("documentId", "key");

-- AddForeignKey
ALTER TABLE "InvoiceFingerprint" ADD CONSTRAINT "InvoiceFingerprint_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceFingerprint" ADD CONSTRAINT "InvoiceFingerprint_claimId_fkey" FOREIGN KEY ("claimId") REFERENCES "Claim"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceFingerprint" ADD CONSTRAINT "InvoiceFingerprint_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

