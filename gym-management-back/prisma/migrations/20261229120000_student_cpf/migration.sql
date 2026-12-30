-- AlterTable
ALTER TABLE "Student" ADD COLUMN     "cpf" TEXT,
ADD COLUMN     "guardianCpf" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Student_tenantId_cpf_key" ON "Student"("tenantId", "cpf");
