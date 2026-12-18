import assert from "node:assert/strict";
import test from "node:test";
import type { Prisma } from "@/app/generated/prisma/client";
import { requireNoUnassistedPractice, TutorAiServiceError } from "./service";

test("practice in an old or deleted chat does not block a new chat", async () => {
  const records = [
    { id: "old", courseId: "course", studentId: "student", chatSessionId: "old-chat",
      status: "ACTIVE", answerCount: 0 },
    { id: "orphan", courseId: "course", studentId: "student", chatSessionId: null,
      status: "ACTIVE", answerCount: 0 },
  ];
  const lookup = async (where: Prisma.PracticeSessionWhereInput) => records.find((record) =>
    Object.entries(where).every(([key, value]) => record[key as keyof typeof record] === value)
  ) ?? null;
  await requireNoUnassistedPractice("course", "student", "new-chat", lookup);
  await assert.rejects(
    requireNoUnassistedPractice("course", "student", "old-chat", lookup),
    (error: unknown) => error instanceof TutorAiServiceError && error.status === 409,
  );
  records[0].answerCount = 1;
  await requireNoUnassistedPractice("course", "student", "old-chat", lookup);
});
