type NoticeStorage = Pick<Storage, "getItem" | "setItem">;
const shownNotices = new Set<string>();

export function claimPosttestNotice(userId: string, courseId: string, storage: NoticeStorage | null) {
  const key = `tutor:posttest-ready:v1:${encodeURIComponent(userId)}:${encodeURIComponent(courseId)}`;
  if (shownNotices.has(key)) return false;
  try {
    if (storage?.getItem(key)) {
      shownNotices.add(key);
      return false;
    }
    storage?.setItem(key, "shown");
  } catch {
    // When browser storage is unavailable, still announce once during this page session.
  }
  shownNotices.add(key);
  return true;
}
