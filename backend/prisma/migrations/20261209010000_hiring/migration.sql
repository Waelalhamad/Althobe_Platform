-- Hiring for كشخة (ADR-023): job postings published to the careers page, and the applications
-- people send from it. Applications are personal data, read only with hiring.manage.

-- CreateTable
CREATE TABLE "job_postings" (
    "id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "place" TEXT NOT NULL,
    "work_type" TEXT NOT NULL DEFAULT 'FULL_TIME',
    "description" TEXT NOT NULL,
    "requirements" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "published_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "job_postings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_applications" (
    "id" UUID NOT NULL,
    "number" SERIAL NOT NULL,
    "job_id" UUID NOT NULL,
    "full_name" TEXT NOT NULL,
    "gender" TEXT NOT NULL,
    "age" INTEGER NOT NULL,
    "city" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "whatsapp" TEXT,
    "email" TEXT,
    "education" TEXT NOT NULL,
    "experience_years" INTEGER NOT NULL,
    "experience" TEXT,
    "skills" TEXT,
    "currently_working" BOOLEAN NOT NULL DEFAULT false,
    "expected_salary" TEXT,
    "available_from" TEXT,
    "message" TEXT,
    "cv_key" TEXT,
    "cv_type" TEXT,
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "notes" TEXT,
    "ip" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "job_applications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_job_postings_status" ON "job_postings"("status");

-- CreateIndex
CREATE UNIQUE INDEX "uq_job_applications_number" ON "job_applications"("number");

-- CreateIndex
CREATE INDEX "idx_job_applications_job" ON "job_applications"("job_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_job_applications_status" ON "job_applications"("status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_job_applications_phone" ON "job_applications"("phone");

-- AddForeignKey
ALTER TABLE "job_postings" ADD CONSTRAINT "job_postings_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_applications" ADD CONSTRAINT "job_applications_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "job_postings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
