import { trackImport } from "./imports";
import { plainText } from "@core/plainError";
import { CheckBoxOutlineBlankRounded, CheckBoxRounded, CheckCircleRounded, CloudDownloadRounded, LibraryAddRounded } from "@mui/icons-material";
import { Box, Button, ButtonBase, CircularProgress, LinearProgress, TextField, Typography } from "@mui/material";
import { useLibrary } from "@core/library";
import { copyProgress, dismissCopy, pauseCopy, resumeCopy, startCopyAll, stopCopy, useCopyJobs } from "@core/chatCopy";
import type { ChatTopic } from "@core/types";
import { useEffect, useMemo, useState } from "react";
import { type ImportVideo, type Source, findSources, importVideos, listVideos, placeOf, sourceTopics } from "./importer";
import type { Cat } from "./model";
import { ACCENT } from "./theme";

const gb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`);
const SHOWN = 200;

/** "Add from Nimbus": pick videos already in Nimbus and copy them in (no upload). */
export function FromNimbus({ cat, onClose }: { cat: Exclude<Cat, "unsorted">; onClose: () => void }) {
  const offline = useLibrary((s) => s.offline);
  const [sources, setSources] = useState<Source[] | null>(null);
  const [source, setSource] = useState<string>("");
  const [list, setList] = useState<{ videos: ImportVideo[]; split: number; more?: boolean } | null>(null);
  const [chatFilter, setChatFilter] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState("");
  // How many of the list are on screen; "Show more" adds a page. A new filter starts again at one page.
  const [limit, setLimit] = useState(SHOWN);
  useEffect(() => setLimit(SHOWN), [filter]);
  const [show, setShow] = useState("");
  const [step, setStep] = useState("");
  const [result, setResult] = useState<{ done: number; asked: number } | null>(null);
  const [topics, setTopics] = useState<ChatTopic[]>([]);
  const [topic, setTopic] = useState<number | undefined>();

  useEffect(() => {
    findSources().then(
      (s) => {
        setSources(s);
        if (s.length) setSource(s[0].id);
      },
      (e) => setError(plainText(e)),
    );
  }, []);

  useEffect(() => {
    setTopics([]);
    setTopic(undefined);
    if (source) sourceTopics(source).then(setTopics);
  }, [source]);
  useEffect(() => {
    if (!source) return;
    setList(null);
    setPicked(new Set());
    setError("");
    listVideos(source, false, topic).then(setList, (e) => setError(`Couldn't read it: ${plainText(e)}`));
  }, [source, topic]);

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return (list?.videos || []).filter((v) => !q || `${v.folder}/${v.name}`.toLowerCase().includes(q));
  }, [list, filter]);
  const chosen = (list?.videos || []).filter((v) => picked.has(v.key));
  const toggle = (k: string) => setPicked((p) => {
    const n = new Set(p);
    if (n.has(k)) n.delete(k);
    else n.add(k);
    return n;
  });
  const src = sources?.find((x) => x.id === source);
  const where = src?.group === "chat" ? "this chat" : "Nimbus";
  const nimbusSources = (sources || []).filter((x) => x.group === "nimbus");
  const chatSources = useMemo(() => {
    const q = chatFilter.trim().toLowerCase();
    return (sources || []).filter((x) => x.group === "chat" && (!q || x.label.toLowerCase().includes(q)));
  }, [sources, chatFilter]);
  const loadMore = async () => {
    setLoadingMore(true);
    try {
      setList(await listVideos(source, true, topic));
    } catch (e: any) {
      setError(plainText(e));
    } finally {
      setLoadingMore(false);
    }
  };
  const allShown = shown.length > 0 && shown.filter((v) => !v.have).every((v) => picked.has(v.key));

  const start = async () => {
    setError("");
    setResult(null);
    try {
      const n = chosen.length;
      const job = trackImport(`Importing ${n} video${n === 1 ? "" : "s"}`, `${n} video${n === 1 ? "" : "s"} imported`);
      let done = 0;
      try {
        done = await importVideos(source, chosen, { cat, show }, (text, d, t) => {
          setStep(text);
          job.step(text, d, t);
        });
      } finally {
        job.end(done > 0);
      }
      setResult({ done, asked: chosen.length });
      setPicked(new Set());
      listVideos(source, false, topic).then(setList, () => {});
    } catch (e: any) {
      setError(plainText(e));
      // Some may have arrived: show them as already here, so trying again copies only the rest.
      setPicked(new Set());
      listVideos(source, false, topic).then(setList, () => {});
    } finally {
      setStep("");
    }
  };

  return (
    <Box data-testid="from-nimbus" sx={{ mt: 3, p: { xs: 2, md: 3 }, borderRadius: 3, background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.1)" }}>
      <Typography variant="h6" sx={{ mb: 0.5 }}>Add from Nimbus or a Telegram chat</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Telegram copies the videos into your Nimbus TV channel, so nothing is uploaded again. The originals stay where they are.
      </Typography>

      {nimbusSources.length > 0 && (
        <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap", mb: 1.5, alignItems: "center" }}>
          <Typography variant="body2" color="text.secondary" sx={{ mr: 0.5 }}>Nimbus:</Typography>
          {nimbusSources.map((s) => (
            <Button key={s.id} data-nav data-testid="nimbus-source" variant={s.id === source ? "contained" : "outlined"} onClick={() => setSource(s.id)}
              sx={s.id === source ? { background: ACCENT, color: "#fff" } : undefined}>
              {s.label}
            </Button>
          ))}
        </Box>
      )}
      {(sources || []).some((x) => x.group === "chat") && (
        <Box sx={{ mb: 2 }}>
          <Box sx={{ display: "flex", gap: 1, alignItems: "center", mb: 1 }}>
            <Typography variant="body2" color="text.secondary">Groups, channels and chats:</Typography>
            <TextField size="small" placeholder="Find a chat" value={chatFilter} onChange={(e) => setChatFilter(e.target.value)} sx={{ maxWidth: 260 }}
              inputProps={{ "data-nav": true, "data-testid": "chat-source-filter", "aria-label": "Find a chat" }} />
          </Box>
          <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap", maxHeight: 132, overflowY: "auto" }}>
            {chatSources.map((s) => (
              <Button key={s.id} data-nav data-testid="chat-source" size="small" variant={s.id === source ? "contained" : "outlined"} onClick={() => setSource(s.id)}
                sx={s.id === source ? { background: ACCENT, color: "#fff" } : { borderColor: "rgba(255,255,255,0.2)", color: "#fff" }}>
                {s.label}<Box component="span" sx={{ ml: 0.75, opacity: 0.6, fontWeight: 500 }}>{s.kind}</Box>
              </Button>
            ))}
            {!chatSources.length && <Typography variant="body2" color="text.secondary">No chat matches.</Typography>}
          </Box>
        </Box>
      )}
      {sources && !sources.length && <Typography color="text.secondary">Nothing to copy from in this Telegram account.</Typography>}
      {!list && !error && sources?.length !== 0 && (
        <Box sx={{ display: "flex", gap: 1.5, alignItems: "center", py: 2 }}>
          <CircularProgress size={20} /> <Typography color="text.secondary">Reading {src?.group === "chat" ? src.label : "your Nimbus library"}…</Typography>
        </Box>
      )}

      {src?.group === "chat" && topics.length > 0 && (
        <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap", mb: 1.5, alignItems: "center" }} data-testid="tv-topics">
          <Typography variant="body2" color="text.secondary" sx={{ mr: 0.5 }}>Topics:</Typography>
          {[{ id: 0, title: "All" }, ...topics].map((t) => {
            const on = (topic || 0) === t.id;
            return (
              <Button key={t.id} data-nav data-testid="tv-topic" size="small" variant={on ? "contained" : "outlined"} onClick={() => setTopic(t.id || undefined)}
                sx={on ? { background: ACCENT, color: "#fff" } : { borderColor: "rgba(255,255,255,0.2)", color: "#fff" }}>
                {t.title}
              </Button>
            );
          })}
        </Box>
      )}
      {src?.group === "chat" && <ImportJobs chatId={source.slice(5)} />}

      {list && (
        <>
          <Typography data-testid="nimbus-count" variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            {list.videos.length ? `${list.videos.length}${list.more ? "+" : ""} video${list.videos.length === 1 ? "" : "s"} in ${where}` : `No videos in ${where} that can be copied.`}
            {list.split > 0 && ` · ${list.split} over 2 GB can't be copied (they're stored in parts) — add those from the file instead.`}
          </Typography>
          {src?.group === "chat" && list.videos.length > 0 && (
            <Box sx={{ mb: 1.5, p: 1.5, borderRadius: 2, background: "rgba(255,255,255,0.05)" }}>
              {cat !== "movies" && (
                <TextField size="small" label={topics.length && !topic ? "Show name (empty: each topic is a show, or read from file names)" : "Show name (empty: read it from each file name)"}
                  value={show} onChange={(e) => setShow(e.target.value)} sx={{ mb: 1.25, maxWidth: 560 }} fullWidth inputProps={{ "data-nav": true, "data-testid": "import-all-show" }} />
              )}
              <Button data-nav data-testid="import-all" startIcon={<LibraryAddRounded />} disabled={offline}
                onClick={() => {
                  const t = topics.find((x) => x.id === topic);
                  startCopyAll({
                    chatId: source.slice(5), title: src.label, kind: "all", only: "video", topic, topics, folder: "/",
                    perTopic: cat !== "movies" && !topic && topics.length > 0, extra: { cat, show: show || (cat !== "movies" && t && t.id !== 1 ? t.title : "") },
                  });
                }}
                sx={{ background: ACCENT, color: "#fff", px: 2.5 }}>
                Import every video from {topic ? topics.find((x) => x.id === topic)?.title || "this topic" : "this chat"}
              </Button>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                All of them, not only the ones loaded here. It keeps going in the background, carries on after a restart, and never copies a video twice.
              </Typography>
            </Box>
          )}
          {list.videos.length > 8 && (
            <TextField size="small" label="Filter" value={filter} onChange={(e) => setFilter(e.target.value)} sx={{ mb: 1.5, maxWidth: 420 }} fullWidth
              inputProps={{ "data-nav": true, "data-testid": "nimbus-filter" }} />
          )}
          {shown.length > 1 && (
            <Button data-nav size="small" data-testid="nimbus-all" sx={{ mb: 1 }}
              onClick={() => setPicked((p) => {
                const n = new Set(p);
                for (const v of shown) if (!v.have) allShown ? n.delete(v.key) : n.add(v.key);
                return n;
              })}>
              {allShown ? "Clear" : `Select all${filter ? " shown" : ""}`}
            </Button>
          )}
          <Box sx={{ maxHeight: 420, overflowY: "auto", pr: 1 }}>
            {shown.slice(0, limit).map((v) => {
              const on = picked.has(v.key);
              return (
                <ButtonBase key={v.key} data-nav data-testid="nimbus-video" data-have={v.have || undefined} aria-pressed={on} disabled={v.have} onClick={() => toggle(v.key)}
                  sx={{ display: "flex", width: "100%", justifyContent: "flex-start", gap: 1.5, textAlign: "left", py: 1, px: 1, borderRadius: 2, opacity: v.have ? 0.5 : 1,
                    "&:hover, &:focus-visible": { background: "rgba(255,255,255,0.08)", outline: "2px solid #fff" } }}>
                  {v.have ? <CheckCircleRounded sx={{ color: "#7ee0a1" }} /> : on ? <CheckBoxRounded sx={{ color: ACCENT }} /> : <CheckBoxOutlineBlankRounded sx={{ opacity: 0.6 }} />}
                  <Box sx={{ minWidth: 0, flex: 1 }}>
                    <Typography noWrap title={v.name}>{v.name}</Typography>
                    <Typography variant="body2" color="text.secondary" noWrap>
                      {v.have ? "Already in Nimbus TV" : on ? `→ ${placeOf(v, { cat, show }).folder}` : `${v.folder ? `${v.folder} · ` : ""}${gb(v.size)}`}
                    </Typography>
                  </Box>
                </ButtonBase>
              );
            })}
            {shown.length > limit && (
              <Button data-nav data-testid="nimbus-show-more" onClick={() => setLimit((n) => n + SHOWN)} sx={{ mt: 1, mr: 1 }}>
                {shown.length - limit <= SHOWN ? `Show the other ${shown.length - limit}` : `Show ${SHOWN} more (${shown.length - limit} not shown yet)`}
              </Button>
            )}
            {list.more && (
              <Button data-nav data-testid="nimbus-more" onClick={loadMore} disabled={loadingMore} sx={{ mt: 1 }}>{loadingMore ? "Loading…" : "Load older videos"}</Button>
            )}
          </Box>

          {chosen.length > 0 && (
            <Box sx={{ mt: 2 }}>
              {cat !== "movies" && (
                <TextField label="Show name (leave empty to read it from each file name)" value={show} onChange={(e) => setShow(e.target.value)} sx={{ mb: 2, maxWidth: 520 }} fullWidth
                  inputProps={{ "data-nav": true, "data-testid": "nimbus-show" }} />
              )}
              <Box sx={{ display: "flex", gap: 1.5, alignItems: "center", flexWrap: "wrap" }}>
                <Button data-nav data-testid="nimbus-start" size="large" startIcon={<CloudDownloadRounded />} onClick={start} disabled={!!step || offline}
                  sx={{ background: ACCENT, color: "#fff", px: 3 }}>
                  Copy {chosen.length} video{chosen.length === 1 ? "" : "s"} · {gb(chosen.reduce((s, v) => s + v.size, 0))}
                </Button>
                {step && (
                  <>
                    <CircularProgress size={18} />
                    <Typography data-testid="nimbus-step" color="text.secondary">{step}</Typography>
                  </>
                )}
              </Box>
            </Box>
          )}
        </>
      )}

      {result && (
        <Typography data-testid="nimbus-result" sx={{ mt: 2, color: result.done === result.asked ? "#7ee0a1" : "warning.main" }}>
          {result.done === result.asked
            ? `Added ${result.done} video${result.done === 1 ? "" : "s"}. Posters and seek previews are made in the background.`
            : `Added ${result.done} of ${result.asked}. The rest didn't show up yet: pull to refresh in a minute, they'll be in Unsorted.`}
        </Typography>
      )}
      {error && <Typography color="error" sx={{ mt: 2 }} data-testid="nimbus-error">{error}</Typography>}
      <Button data-nav sx={{ mt: 2 }} onClick={onClose}>Close</Button>
    </Box>
  );
}

/** "Import every video" jobs for this chat: progress, pause, resume, stop. */
function ImportJobs({ chatId }: { chatId: string }) {
  const account = useLibrary((s) => s.account?.id);
  const jobs = useCopyJobs((s) => s.jobs).filter((j) => j.chatId === chatId && (!account || !j.account || j.account === account));
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!jobs.some((j) => j.state === "waiting")) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  });
  if (!jobs.length) return null;
  return (
    <Box sx={{ mb: 2, display: "flex", flexDirection: "column", gap: 1 }}>
      {jobs.map((j) => {
        const n = `${j.copied} video${j.copied === 1 ? "" : "s"} added`;
        const text = j.state === "done" ? `Done · ${n}`
          : j.state === "paused" ? `Paused · ${n}`
          : j.state === "waiting" ? `Telegram asked to slow down · going on in ${Math.max(1, Math.ceil(((j.waitUntil || now) - now) / 1000))} s · ${n}`
          : j.state === "error" ? j.error || "Stopped"
          : `Importing… ${n}`;
        const p = copyProgress(j);
        return (
          <Box key={j.id} data-testid="import-job" data-state={j.state} sx={{ p: 1.5, borderRadius: 2, border: "1px solid rgba(255,255,255,0.12)" }}>
            <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
              <Typography sx={{ flex: 1, minWidth: 200 }} data-testid="import-job-status">
                <b>{j.topic && j.topics[j.topic] ? `${j.title} · ${j.topics[j.topic]}` : j.title}</b> — {text}
              </Typography>
              {(j.state === "running" || j.state === "waiting") && <Button data-nav size="small" onClick={() => pauseCopy(j.id)}>Pause</Button>}
              {(j.state === "paused" || j.state === "error") && <Button data-nav size="small" onClick={() => resumeCopy(j.id)}>Resume</Button>}
              <Button data-nav size="small" onClick={() => (j.state === "done" ? dismissCopy(j.id) : stopCopy(j.id))}>{j.state === "done" ? "Hide" : "Stop"}</Button>
            </Box>
            {j.state !== "done" && j.state !== "error" && (
              <LinearProgress sx={{ mt: 1 }} variant={p === null ? "indeterminate" : "determinate"} value={(p || 0) * 100} />
            )}
          </Box>
        );
      })}
    </Box>
  );
}
