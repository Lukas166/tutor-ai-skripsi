"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ClipboardCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { AssessmentOverview } from "@/components/assessment/types";
import { cn } from "@/lib/utils";
import { claimPosttestNotice } from "./posttest-notice";

export function TutorPosttestShortcut({ userId, courseId, progressVersion, availability }: {
  userId: string; courseId: string; progressVersion: string;
  availability: AssessmentOverview["posttest"] | null;
}) {
  const availabilityKey = JSON.stringify(availability);
  const availableFromServer = availability?.available ?? false;
  const [checked, setChecked] = useState<{
    source: string;
    posttest: AssessmentOverview["posttest"];
  } | null>(null);
  // A newly loaded session/overview supersedes an older background check.
  const posttest = checked?.source === availabilityKey ? checked.posttest : availability;
  const [announcementOpen, setAnnouncementOpen] = useState(false);
  const [hoverOpen, setHoverOpen] = useState(false);
  const announcementTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const retryDelays = [1500, 4000, 10000];
    let retryIndex = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let checking = false;
    async function checkAvailability() {
      if (checking || controller.signal.aborted) return;
      checking = true;
      clearTimeout(retryTimer);
      try {
        const response = await fetch(`/api/mahasiswa/courses/${courseId}/assessment`, {
          cache: "no-store", signal: controller.signal,
        });
        if (!response.ok) throw new Error(`Assessment status: ${response.status}`);
        const data: AssessmentOverview = await response.json();
        if (controller.signal.aborted) return;
        setChecked({ source: availabilityKey, posttest: data.posttest });
        if (data.posttest.available) return;
      } catch {
        // Preserve server data on failure; retry briefly for delayed progress writes.
      } finally {
        checking = false;
      }
      if (!controller.signal.aborted && retryIndex < retryDelays.length) {
        retryTimer = setTimeout(() => void checkAvailability(), retryDelays[retryIndex++]);
      }
    }
    function recheck() {
      if (document.visibilityState === "hidden") return;
      retryIndex = 0;
      void checkAvailability();
    }
    if (!availableFromServer) void checkAvailability();
    window.addEventListener("focus", recheck);
    window.addEventListener("online", recheck);
    return () => {
      controller.abort();
      clearTimeout(retryTimer);
      window.removeEventListener("focus", recheck);
      window.removeEventListener("online", recheck);
    };
  }, [courseId, progressVersion, availabilityKey, availableFromServer]);

  useEffect(() => {
    if (!posttest?.available || posttest.status !== "NOT_STARTED") return;
    // Claim only when the mounted component can actually show the notice.
    const timer = setTimeout(() => {
      let storage: Storage | null = null;
      try { storage = window.localStorage; } catch { /* Use the in-memory fallback. */ }
      if (!claimPosttestNotice(userId, courseId, storage)) return;
      setAnnouncementOpen(true);
      announcementTimer.current = setTimeout(() => setAnnouncementOpen(false), 6000);
    }, 0);
    return () => {
      clearTimeout(timer);
      if (announcementTimer.current) clearTimeout(announcementTimer.current);
    };
  }, [userId, courseId, posttest?.available, posttest?.status]);

  if (!posttest?.available) return null;
  const submitted = posttest.status === "SUBMITTED";
  const label = submitted ? "Lihat hasil post-test"
    : posttest.status === "IN_PROGRESS" ? "Lanjutkan post-test" : "Mulai post-test";

  return (
    <Tooltip open={announcementOpen || hoverOpen} onOpenChange={setHoverOpen}>
      <TooltipTrigger asChild>
        <Button asChild variant="ghost" size="icon-sm" aria-label={label}
          className={cn("relative text-foreground", announcementOpen && "motion-safe:animate-bounce")}
          onClick={() => setAnnouncementOpen(false)}>
          <Link href={`/mahasiswa/courses/${courseId}/posttest${submitted ? "/result" : ""}`}>
            <ClipboardCheck className="size-5" />
            {!submitted && <span className="absolute right-0.5 top-0.5 size-2 rounded-full bg-foreground" aria-hidden="true" />}
          </Link>
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={8}
        className={cn(announcementOpen && "motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-95")}
        aria-live="polite">
        {announcementOpen ? "Post-test siap dikerjakan!" : label}
      </TooltipContent>
    </Tooltip>
  );
}
