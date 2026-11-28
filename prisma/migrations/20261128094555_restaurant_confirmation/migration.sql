-- AlterEnum
ALTER TYPE "bill_status" ADD VALUE 'rejected';

-- AlterTable
ALTER TABLE "bills" ADD COLUMN     "confirm_by" TIMESTAMPTZ(6),
ADD COLUMN     "confirmed_at" TIMESTAMPTZ(6),
ADD COLUMN     "escalated_at" TIMESTAMPTZ(6),
ADD COLUMN     "reject_reason" TEXT,
ADD COLUMN     "rejected_at" TIMESTAMPTZ(6),
ADD COLUMN     "reminded_at" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "notifications" ADD COLUMN     "channel" TEXT NOT NULL DEFAULT 'email';

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "restaurants_confirmed_at" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "restaurants" ADD COLUMN     "opening_hours" JSONB;

-- CreateIndex
CREATE INDEX "bills_status_confirm_by_idx" ON "bills"("status", "confirm_by");
