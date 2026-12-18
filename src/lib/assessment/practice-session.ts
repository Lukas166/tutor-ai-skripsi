import type { Prisma } from "@/app/generated/prisma/client";
import prisma from "@/lib/prisma";

type PracticeView = {
  id: string;
  status: string;
  hintCount: number;
  answerCount: number;
  indicatorCode: string;
  concept: string;
  code: string;
  question: string;
  options: Prisma.JsonValue;
  answerKey: "A" | "B" | "C" | "D";
  events: Prisma.JsonValue[];
};

export async function readPracticeSession(studentId: string, courseId: string, practiceId: string) {
  // The full snapshot remains private; the local grading key is released after starting.
  const rows = await prisma.$queryRaw<PracticeView[]>`
    SELECT p.id,p.status,p."hintCount",p."answerCount",i.code AS "indicatorCode",
      c.name AS concept,p."questionSnapshot"->>'code' AS code,
      p."questionSnapshot"->>'question' AS question,p."questionSnapshot"->'options' AS options,
      p."questionSnapshot"->>'correctOption' AS "answerKey",
      COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id',e.id,'kind',e.kind,'selectedOption',e."selectedOption",'isCorrect',e."isCorrect",
        'feedback',e.feedback,'sources',e.sources
      ) ORDER BY e."createdAt",e.id) FROM practice_event e
        WHERE e."practiceSessionId"=p.id),'[]'::jsonb) AS events
    FROM practice_session p
    JOIN domain_indicator i ON i.id=p."indicatorId"
    JOIN domain_concept c ON c.id=i."conceptId"
    JOIN course co ON co.id=p."courseId" AND co."isActive"=true
    WHERE p.id=${practiceId} AND p."studentId"=${studentId} AND p."courseId"=${courseId}
      AND EXISTS (SELECT 1 FROM enrollment en WHERE en."courseId"=co.id
        AND en."userId"=${studentId} AND en."isActive"=true)
      AND EXISTS (SELECT 1 FROM assessment_attempt a WHERE a."courseId"=co.id
        AND a."studentId"=${studentId} AND a.kind='PRE' AND a.status='SUBMITTED')
  `;
  return rows[0] ?? null;
}

export function practiceForClient(practice: PracticeView | null) {
  if (!practice) return null;
  return {
    ...practice,
    answerKey: practice.status === "ACTIVE" || practice.status === "COMPLETED"
      ? practice.answerKey : null,
  };
}

export async function changePracticeStatus(
  studentId: string, courseId: string, practice: PracticeView, status: "ACTIVE" | "DISMISSED",
) {
  const changed = await prisma.practiceSession.updateMany({
    where: { id: practice.id, studentId, courseId,
      OR: [
        { status: "OFFERED" },
        ...(status === "DISMISSED" ? [{ status: "ACTIVE",
          OR: [{ answerCount: { gt: 0 } }, { hintCount: { gt: 0 } }] }] : []),
      ] },
    data: { status },
  });
  return changed.count ? { ...practice, status }
    : readPracticeSession(studentId, courseId, practice.id);
}
