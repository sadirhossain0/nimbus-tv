import { Box, LinearProgress, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { FinishWatch, Job, Pace, finishedText, summarize, worthNotifyingAll } from "@core/activity";
import { useCopyJobs } from "@core/chatCopy";
import { useLibrary } from "@core/library";
import { useOffline } from "@core/offline";
import { fmtWait } from "@core/plainError";
import { useTransfers } from "@core/transfers";
import { useDownloads } from "./downloads";
import { showUploadNotice } from "./UploadLinksCard";
import { useParty } from "./party";
import { useImports } from "./imports";

/** How many were in the download queue when this round started (it only shrinks as they finish). */
let downloadBatch = 0;
let downloadStart = 0;
let downloadFailed = false;
/** The videos of this round, to tell a finished round from a cancelled one. */
let downloadKeys = new Set<string>();

/** Everything long-running, as jobs: uploads, copies from chats and downloads for offline. */
export function currentJobs(): Job[] {
  const jobs: Job[] = [];
  for (const t of useTransfers.getState().transfers) {
    if (t.status !== "running" && t.status !== "queued" && t.status !== "paused") continue;
    const up = t.kind === "upload";
    jobs.push({
      id: `t:${t.id}`, unit: "bytes", done: t.done, total: t.size || undefined, startedAt: t.started, paused: t.status === "paused",
      label: `${up ? "Uploading" : "Saving"} ${t.name}`, doneLabel: `${t.name} ${up ? "added" : "saved"}`,
      batch: up ? "upload" : "save", batchLabel: (n) => `${n} videos ${up ? "added" : "saved"}`,
    });
  }
  for (const j of useCopyJobs.getState().jobs) {
    if (j.state === "done" || j.state === "error") continue;
    jobs.push({
      id: `c:${j.id}`, unit: "items", done: j.copied + j.skipped, total: j.total, startedAt: j.createdAt, paused: j.state === "paused",
      waitUntil: j.state === "waiting" ? j.waitUntil : undefined,
      label: `Importing from ${j.title}`, doneLabel: `Import from ${j.title} finished`,
    });
  }
  for (const [id, j] of Object.entries(useImports.getState().jobs)) {
    jobs.push({ id: `i:${id}`, unit: "items", done: j.done, total: j.total, startedAt: j.startedAt, label: j.label, doneLabel: j.doneLabel });
  }
  const { queue, current, error } = useDownloads.getState();
  if (queue.length) {
    if (!downloadBatch) {
      downloadStart = Date.now();
      downloadFailed = false;
      downloadKeys = new Set();
    }
    queue.forEach((k) => downloadKeys.add(k));
    downloadBatch = Math.max(downloadBatch, queue.length);
    const pct = current ? useOffline.getState().saving[current] ?? 0 : 0;
    const name = queue.length === 1 && current ? useLibrary.getState().files.find((f) => f.key === current)?.name : undefined;
    jobs.push({
      id: "d", unit: "items", done: downloadBatch - queue.length + pct, total: downloadBatch, startedAt: downloadStart,
      label: name ? `Downloading ${name}` : `Downloading ${queue.length} videos`,
      doneLabel: downloadBatch === 1 ? "Download finished" : `${downloadBatch} downloads finished`,
    });
  } else {
    if (error) downloadFailed = true;
    downloadBatch = 0;
  }
  return jobs;
}

function ended(id: string): "done" | "failed" | "stopped" | "running" {
  const [kind, key] = [id.slice(0, 1), id.slice(2)];
  if (kind === "t") {
    const h = useTransfers.getState().history.find((t) => t.id === key);
    return h?.status === "done" ? "done" : h?.status === "error" ? "failed" : "stopped";
  }
  if (kind === "c") {
    const j = useCopyJobs.getState().jobs.find((x) => x.id === key);
    return j?.state === "done" ? "done" : j?.state === "error" ? "failed" : "stopped";
  }
  if (kind === "i") return useImports.getState().ended[key] ? "done" : "failed";
  if (downloadFailed || useDownloads.getState().error) return "failed";
  // Cancelled ones leave the queue without being saved.
  const saved = useOffline.getState().keys;
  return [...downloadKeys].every((k) => saved.has(k)) ? "done" : "stopped";
}

const paces = new Map<string, Pace>();

/** Says when a long job finishes: a banner in the app (never takes the remote's focus). */
export function useFinishNotices() {
  useEffect(() => {
    const watch = new FinishWatch();
    const check = () => {
      const done = watch.update(currentJobs(), ended);
      if (!worthNotifyingAll(done, Date.now(), document.hidden)) return;
      const text = finishedText(done);
      if (document.hidden && typeof Notification !== "undefined" && Notification.permission === "granted") new Notification("Nimbus TV", { body: text });
      else showUploadNotice(text);
    };
    check();
    const subs = [useTransfers.subscribe(check), useCopyJobs.subscribe(check), useDownloads.subscribe(check), useOffline.subscribe(check), useImports.subscribe(check)];
    return () => subs.forEach((u) => u());
  }, []);
}

/**
 * One quiet line for what's running, in a corner. Not focusable, so it never takes the remote's
 * focus; the player hides it.
 */
export function ActivityPill({ wide }: { wide: boolean }) {
  const [, tick] = useState(0);
  useTransfers((s) => s.transfers);
  useCopyJobs((s) => s.jobs);
  useDownloads((s) => s.queue);
  useOffline((s) => s.saving);
  useImports((s) => s.jobs);
  const jobs = currentJobs();
  const busy = jobs.length > 0;
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [busy]);
  const now = Date.now();
  for (const id of paces.keys()) if (!jobs.some((j) => j.id === id)) paces.delete(id);
  const left = new Map(jobs.map((j) => {
    let p = paces.get(j.id);
    if (!p) paces.set(j.id, (p = new Pace()));
    p.add(now, j.done);
    return [j.id, p.secondsLeft(j, now)] as const;
  }));
  const s = summarize(jobs, now, (j) => left.get(j.id) ?? null);
  // Sit above the watch-party bar when it's showing.
  const lift = useParty((p) => !!(p.party || p.invites.length)) ? 76 : 0;
  if (!s) return null;
  return (
    <Box role="status" data-testid="activity-pill"
      sx={{ position: "fixed", zIndex: 25, pointerEvents: "none", right: wide ? 24 : 12, left: wide ? "auto" : 12, bottom: wide ? 24 + lift : `calc(${80 + lift}px + env(safe-area-inset-bottom))`,
        width: wide ? 300 : "auto", borderRadius: 2.5, overflow: "hidden", bgcolor: "rgba(20,20,24,0.92)", border: "1px solid rgba(255,255,255,0.08)", boxShadow: "0 8px 28px rgba(0,0,0,0.45)" }}>
      <Box sx={{ px: 2, py: 1 }}>
        <Typography noWrap sx={{ fontWeight: 700, fontSize: 14 }}>{s.head}</Typography>
        <Typography noWrap sx={{ fontSize: 12.5, color: "rgba(255,255,255,0.6)" }}>
          {s.waitSeconds != null ? `Telegram asked to wait ${fmtWait(s.waitSeconds)}` : s.detail || "Starting…"}
        </Typography>
      </Box>
      <LinearProgress variant={s.fraction == null ? "indeterminate" : "determinate"} value={(s.fraction ?? 0) * 100} sx={{ height: 3 }} aria-hidden />
    </Box>
  );
}
