export const assessmentStatusLabels = {
  PRETEST_NOT_STARTED: "Belum mulai pre-test",
  PRETEST_IN_PROGRESS: "Pre-test sedang dikerjakan",
  POSTTEST_NOT_STARTED: "Post-test belum dimulai",
  POSTTEST_IN_PROGRESS: "Post-test sedang dikerjakan",
  COMPLETED: "Kedua tes selesai",
} as const;

export type AssessmentResultStatus = keyof typeof assessmentStatusLabels;

export type AssessmentResultRow = {
  studentId: string;
  name: string;
  npm: string | null;
  pretestPercentage: number | null;
  posttestPercentage: number | null;
  changePercentagePoints: number | null;
  status: AssessmentResultStatus;
};

type CourseOption = { id: string; title: string };

export type AssessmentResults = {
  courses: CourseOption[];
  course: CourseOption | null;
  rows: AssessmentResultRow[];
};

type Student = { id: string; name: string; npm: string | null };
type Attempt = { kind: string; status: string; percentage: number | null };
export type ExportFormat = "csv" | "json";

function getResultStatus(pretest?: Attempt, posttest?: Attempt): AssessmentResultStatus {
  if (!pretest) return "PRETEST_NOT_STARTED";
  if (pretest.status !== "SUBMITTED") return "PRETEST_IN_PROGRESS";
  if (!posttest) return "POSTTEST_NOT_STARTED";
  return posttest.status === "SUBMITTED" ? "COMPLETED" : "POSTTEST_IN_PROGRESS";
}

export function createAssessmentResultRow(student: Student, attempts: Attempt[]): AssessmentResultRow {
  const pretest = attempts.find(({ kind }) => kind === "PRE");
  const posttest = attempts.find(({ kind }) => kind === "POST");
  const pretestPercentage = pretest?.status === "SUBMITTED" ? pretest.percentage : null;
  const posttestPercentage = posttest?.status === "SUBMITTED" ? posttest.percentage : null;
  const changePercentagePoints = pretestPercentage === null || posttestPercentage === null
    ? null
    : posttestPercentage - pretestPercentage;

  return {
    studentId: student.id,
    name: student.name,
    npm: student.npm,
    pretestPercentage,
    posttestPercentage,
    changePercentagePoints,
    status: getResultStatus(pretest, posttest),
  };
}

export function createResultsExport(course: CourseOption, rows: AssessmentResultRow[], format: ExportFormat) {
  const courseSlug = course.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "").slice(0, 80);
  const filename = `hasil-asesmen-${courseSlug || "mata-kuliah"}.${format}`;
  const exportRows = rows.map(({ name, npm, pretestPercentage, posttestPercentage, changePercentagePoints, status }) => ({
    name, npm, pretestPercentage, posttestPercentage, changePercentagePoints, status,
  }));

  if (format === "json") {
    return {
      filename,
      mimeType: "application/json;charset=utf-8",
      content: JSON.stringify({ course, rows: exportRows }, null, 2),
    };
  }

  const header = "mata_kuliah,nama,npm,pre_test_persen,post_test_persen,perubahan_poin_persentase,status";
  const lines = exportRows.map((row) => [course.title, ...Object.values(row)].map(csvCell).join(","));
  return {
    filename,
    mimeType: "text/csv;charset=utf-8",
    content: "\uFEFF" + [header, ...lines].join("\r\n"),
  };
}

function csvCell(value: string | number | null) {
  if (value === null) return "";
  if (typeof value === "number") return String(value);

  // Keep spreadsheet apps from evaluating student names or course titles as formulas.
  const text = /^(?:[\t\r\n]|\s*[=+@＝＋－＠-])/u.test(value) ? "'" + value : value;
  return `"${text.replaceAll('"', '""')}"`;
}
