-- AlterTable
ALTER TABLE "ClassGroup" ADD COLUMN     "privateStudentId" TEXT;

-- CreateTable
CREATE TABLE "EnrollmentSlot" (
    "studentId" TEXT NOT NULL,
    "classGroupId" TEXT NOT NULL,
    "slotId" TEXT NOT NULL,

    CONSTRAINT "EnrollmentSlot_pkey" PRIMARY KEY ("studentId","slotId")
);

-- CreateIndex
CREATE INDEX "EnrollmentSlot_slotId_idx" ON "EnrollmentSlot"("slotId");

-- CreateIndex
CREATE INDEX "ClassGroup_privateStudentId_idx" ON "ClassGroup"("privateStudentId");

-- AddForeignKey
ALTER TABLE "ClassGroup" ADD CONSTRAINT "ClassGroup_privateStudentId_fkey" FOREIGN KEY ("privateStudentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnrollmentSlot" ADD CONSTRAINT "EnrollmentSlot_studentId_classGroupId_fkey" FOREIGN KEY ("studentId", "classGroupId") REFERENCES "Enrollment"("studentId", "classGroupId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnrollmentSlot" ADD CONSTRAINT "EnrollmentSlot_slotId_fkey" FOREIGN KEY ("slotId") REFERENCES "ClassSlot"("id") ON DELETE CASCADE ON UPDATE CASCADE;
