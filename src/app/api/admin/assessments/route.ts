import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/api-utils";
import { createAssessmentResultRow, type AssessmentResults } from "@/lib/assessment/admin-results";
import prisma from "@/lib/prisma";

export async function GET(request: NextRequest) {
  const { error } = await requireAdmin(request);
  if (error) return error;

  const courseId = request.nextUrl.searchParams.get("courseId");
  const courses = await prisma.course.findMany({
    where: {
      OR: [
        { learningConfig: { isNot: null } },
        { assessments: { some: { kind: { in: ["PRE", "POST"] } } } },
      ],
    },
    select: { id: true, title: true },
    orderBy: [{ title: "asc" }, { id: "asc" }],
  });
  const course = courseId === null ? courses[0] : courses.find(({ id }) => id === courseId);
  if (courseId !== null && !course) {
    return NextResponse.json({ error: "Mata kuliah dengan asesmen tidak ditemukan." }, { status: 404 });
  }

  const rows = course ? await getCourseResults(course.id) : [];
  return NextResponse.json<AssessmentResults>({ courses, course: course ?? null, rows }, {
    headers: { "Cache-Control": "private, no-store" },
  });
}

async function getCourseResults(courseId: string) {
  const enrollments = await prisma.enrollment.findMany({
    where: { courseId, user: { role: "mahasiswa" } },
    orderBy: [{ user: { name: "asc" } }, { userId: "asc" }],
    select: {
      user: {
        select: {
          id: true,
          name: true,
          npm: true,
          assessments: {
            where: { courseId, kind: { in: ["PRE", "POST"] } },
            select: { kind: true, status: true, percentage: true },
          },
        },
      },
    },
  });

  return enrollments.map(({ user }) => createAssessmentResultRow(user, user.assessments));
}
