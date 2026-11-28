-- CreateEnum
CREATE TYPE "bill_resolution" AS ENUM ('restaurant_accepted', 'other_restaurant', 'refunded');

-- AlterTable
ALTER TABLE "bills" ADD COLUMN     "resolution" "bill_resolution",
ADD COLUMN     "resolution_note" TEXT,
ADD COLUMN     "resolved_at" TIMESTAMPTZ(6);
