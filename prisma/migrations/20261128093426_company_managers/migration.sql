-- AlterTable
ALTER TABLE "companies" ADD COLUMN     "manager_emails" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "monthly_limit_rsd" INTEGER;
