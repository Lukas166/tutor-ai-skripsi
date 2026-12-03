"use client";

import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, Download } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  assessmentStatusLabels,
  createResultsExport,
  type AssessmentResultRow,
  type AssessmentResults,
  type ExportFormat,
} from "@/lib/assessment/admin-results";

const percentageFormat = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 });
const changeFormat = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2, signDisplay: "exceptZero" });
type ChangeOrder = "ascending" | "descending" | "none";
type ReportRequest = { courseId: string };
type ReportResponse = { request: ReportRequest; report: AssessmentResults | null };

export default function AdminAssessmentsPage() {
  const [request, setRequest] = useState<ReportRequest>({ courseId: "" });
  const [response, setResponse] = useState<ReportResponse | null>(null);
  const [courses, setCourses] = useState<AssessmentResults["courses"]>([]);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [order, setOrder] = useState<ChangeOrder>("none");

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (request.courseId) params.set("courseId", request.courseId);

    async function loadReport() {
      try {
        const response = await fetch(`/api/admin/assessments?${params}`, { signal: controller.signal });
        if (!response.ok) throw new Error("Gagal memuat hasil asesmen.");
        const report: AssessmentResults = await response.json();
        if (controller.signal.aborted) return;
        setCourses(report.courses);
        setResponse({ request, report });
      } catch {
        if (!controller.signal.aborted) setResponse({ request, report: null });
      }
    }

    void loadReport();
    return () => controller.abort();
  }, [request]);

  const loading = response?.request !== request;
  const report = loading ? null : response?.report;
  const rows = filterRows(report?.rows ?? [], search, status, order);
  const course = report?.course;

  function download(format: ExportFormat) {
    if (!course || rows.length === 0) return;
    const file = createResultsExport(course, rows, format);
    const url = URL.createObjectURL(new Blob([file.content], { type: file.mimeType }));
    const link = document.createElement("a");
    link.href = url;
    link.download = file.filename;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Hasil Asesmen</h1>
          <p className="text-muted-foreground">Bandingkan nilai pre-test dan post-test mahasiswa per mata kuliah.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={rows.length === 0} onClick={() => download("csv")}>
            <Download data-icon="inline-start" />
            Unduh CSV
          </Button>
          <Button type="button" variant="outline" disabled={rows.length === 0} onClick={() => download("json")}>
            <Download data-icon="inline-start" />
            Unduh JSON
          </Button>
        </div>
      </header>

      <FieldGroup className="gap-3 lg:flex-row">
        <Field className="min-w-0">
          <FieldLabel htmlFor="assessment-course">Mata kuliah</FieldLabel>
          <Select
            value={request.courseId || course?.id || ""}
            onValueChange={(courseId) => setRequest({ courseId })}
            disabled={courses.length === 0}
          >
            <SelectTrigger id="assessment-course">
              <SelectValue placeholder="Pilih mata kuliah" />
            </SelectTrigger>
            <SelectContent position="popper">
              <SelectGroup>
                {courses.map(({ id, title }) => <SelectItem key={id} value={id}>{title}</SelectItem>)}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel htmlFor="assessment-search">Cari mahasiswa</FieldLabel>
          <Input
            id="assessment-search"
            type="search"
            placeholder="Nama atau NPM"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            disabled={!course}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="assessment-status">Status tes</FieldLabel>
          <Select value={status} onValueChange={setStatus} disabled={!course}>
            <SelectTrigger id="assessment-status"><SelectValue /></SelectTrigger>
            <SelectContent position="popper">
              <SelectGroup>
                <SelectItem value="all">Semua status</SelectItem>
                {Object.entries(assessmentStatusLabels).map(([value, label]) => (
                  <SelectItem key={value} value={value}>{label}</SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
      </FieldGroup>

      {loading && (
        <div role="status" className="flex flex-col gap-2">
          <span className="sr-only">Memuat hasil asesmen.</span>
          <Skeleton className="h-48 w-full" />
        </div>
      )}
      {!loading && !report && (
        <Alert variant="destructive">
          <AlertTitle>Hasil asesmen gagal dimuat</AlertTitle>
          <AlertDescription>
            <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => setRequest({ ...request })}>
              Coba lagi
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {report && !course && <p className="text-muted-foreground">Belum ada mata kuliah dengan asesmen.</p>}
      {report && course && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap justify-between gap-2 text-sm text-muted-foreground">
            <p role="status">{rows.length} dari {report.rows.length} mahasiswa</p>
            <p>Unduhan mengikuti tabel yang ditampilkan.</p>
          </div>
          <ResultsTable
            rows={rows}
            order={order}
            onSort={() => setOrder(order === "descending" ? "ascending" : "descending")}
            emptyMessage={report.rows.length ? "Tidak ada mahasiswa yang cocok dengan filter." : "Belum ada mahasiswa terdaftar."}
          />
          <p className="text-sm text-muted-foreground">Perubahan menunjukkan selisih post-test dan pre-test dalam poin persentase.</p>
        </div>
      )}
    </div>
  );
}

function ResultsTable({ rows, order, onSort, emptyMessage }: {
  rows: AssessmentResultRow[];
  order: ChangeOrder;
  onSort: () => void;
  emptyMessage: string;
}) {
  const SortIcon = { none: ArrowUpDown, ascending: ArrowUp, descending: ArrowDown }[order];

  return (
    <div className="rounded-xl border bg-card">
      <Table>
        <TableCaption className="sr-only">Perbandingan nilai pre-test dan post-test</TableCaption>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead scope="col" className="pl-4">Nama Mahasiswa</TableHead>
            <TableHead scope="col">NPM</TableHead>
            <TableHead scope="col" className="text-right">Pre-test</TableHead>
            <TableHead scope="col" className="text-right">Post-test</TableHead>
            <TableHead scope="col" aria-sort={order} className="text-right">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={onSort}
                aria-label={order === "descending" ? "Urutkan perubahan dari terkecil" : "Urutkan perubahan dari terbesar"}
              >
                Perubahan
                <SortIcon data-icon="inline-end" />
              </Button>
            </TableHead>
            <TableHead scope="col" className="pr-4">Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 && (
            <TableRow>
              <TableCell colSpan={6} className="h-24 whitespace-normal text-center text-muted-foreground">{emptyMessage}</TableCell>
            </TableRow>
          )}
          {rows.map((row) => (
            <TableRow key={row.studentId}>
              <TableCell className="pl-4 font-medium">{row.name}</TableCell>
              <TableCell className="tabular-nums">{row.npm ?? "—"}</TableCell>
              <TableCell className="text-right tabular-nums">{formatPercentage(row.pretestPercentage)}</TableCell>
              <TableCell className="text-right tabular-nums">{formatPercentage(row.posttestPercentage)}</TableCell>
              <TableCell className="pr-4 text-right font-medium tabular-nums">
                {row.changePercentagePoints === null ? "—" : changeFormat.format(row.changePercentagePoints)}
              </TableCell>
              <TableCell className="pr-4">
                <Badge variant={row.status === "COMPLETED" ? "secondary" : "outline"}>
                  {assessmentStatusLabels[row.status]}
                </Badge>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function formatPercentage(value: number | null) {
  return value === null ? "—" : `${percentageFormat.format(value)}%`;
}

function filterRows(rows: AssessmentResultRow[], search: string, status: string, order: ChangeOrder) {
  const query = search.trim().toLocaleLowerCase("id-ID");
  const matchingRows = rows.filter((row) => (
    (status === "all" || row.status === status) &&
    (row.name.toLocaleLowerCase("id-ID").includes(query) || row.npm?.includes(query))
  ));
  if (order === "none") return matchingRows;

  return matchingRows.sort((first, second) => {
    const a = first.changePercentagePoints;
    const b = second.changePercentagePoints;
    if (a === null) return b === null ? 0 : 1;
    if (b === null) return -1;
    return order === "ascending" ? a - b : b - a;
  });
}
