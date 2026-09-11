-- CreateEnum
CREATE TYPE "PolicyStatus" AS ENUM ('ACTIVE', 'LAPSED', 'CANCELLED');

-- AlterTable
ALTER TABLE "Policy" ADD COLUMN     "status" "PolicyStatus" NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN     "validFrom" TIMESTAMP(3),
ADD COLUMN     "validUntil" TIMESTAMP(3);

