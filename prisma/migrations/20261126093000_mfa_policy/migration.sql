-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "authMethod" TEXT NOT NULL DEFAULT 'password';

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "requireMfa" BOOLEAN NOT NULL DEFAULT false;
