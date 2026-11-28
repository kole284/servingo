-- CreateTable
CREATE TABLE "company_email_codes" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "code_hash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "used_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "company_email_codes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "company_email_codes_company_id_email_created_at_idx" ON "company_email_codes"("company_id", "email", "created_at");

-- AddForeignKey
ALTER TABLE "company_email_codes" ADD CONSTRAINT "company_email_codes_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
