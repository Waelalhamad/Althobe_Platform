-- Hiring (ADR-023, amended 2026-12-14): each job's own questions and photos, its own address,
-- the standard fields it asks differently, and its own words after applying.

-- AlterTable
ALTER TABLE "job_postings" ADD COLUMN     "slug" TEXT,
ADD COLUMN     "questions" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "field_modes" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "success_message" TEXT;

-- A job may leave out education, years of experience or "working now".
ALTER TABLE "job_applications" ALTER COLUMN "education" DROP NOT NULL,
ALTER COLUMN "experience_years" DROP NOT NULL,
ALTER COLUMN "currently_working" DROP NOT NULL,
ALTER COLUMN "currently_working" DROP DEFAULT,
ADD COLUMN     "answers" JSONB NOT NULL DEFAULT '{}';

-- CreateTable
CREATE TABLE "job_application_photos" (
    "id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "question_id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "job_application_photos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "uq_job_postings_slug" ON "job_postings"("slug");

-- CreateIndex
CREATE INDEX "idx_job_application_photos_application" ON "job_application_photos"("application_id", "sort_order");

-- AddForeignKey
ALTER TABLE "job_application_photos" ADD CONSTRAINT "job_application_photos_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "job_applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
