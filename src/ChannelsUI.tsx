/** Channels: the page that lists them, making and changing one, and Home's row. */
import { AddRounded, CheckBoxOutlineBlankRounded, CheckBoxRounded, EditRounded, PlayArrowRounded, ShuffleRounded } from "@mui/icons-material";
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, ListItemButton, TextField, Typography } from "@mui/material";
import { useLibrary } from "@core/library";
import { isOffline } from "@core/offline";
import { useMemo, useState } from "react";
import { autoName, type Channel, channelsOf, pickNext, removeChannel, saveChannel, showKey, showsOf, useChannelsRev } from "./channels";
import { useTitles } from "./data";
import { EditCard } from "./ContinueUI";
import type { Title } from "./model";
import { go } from "./nav";
import { useProfiles } from "./profiles";
import { focusFirst } from "./spatial";
import { Card, GUTTER, Row } from "./ui";

function useChannels(titles: Title[]) {
  const profile = useProfiles((s) => s.active);
  const rev = useChannelsRev((s) => s.rev);
  return useMemo(() => channelsOf(profile).map((c) => ({ c, shows: showsOf(c, titles) })), [profile, rev, titles]);
}

/** Offline, a channel plays what's downloaded. */
export const channelCanPlay = () => {
  const off = useLibrary.getState().offline;
  return (v: Title["videos"][number]) => !off || isOffline(v.file.key);
};

/** Starts it; false when there's nothing it can play (offline, or its shows are gone). */
function play(c: Channel, titles: Title[]): boolean {
  const p = pickNext(c, titles, undefined, channelCanPlay());
  if (p) go({ name: "player", titleId: p.t.id, key: p.v.file.key, fromStart: true, channel: c.id });
  return !!p;
}

const nothing = () => (useLibrary.getState().offline ? "You're offline, and none of its episodes are downloaded." : "Its shows aren't in your library any more. Edit it to pick others.");
const line = (shows: Title[]) => {
  const n = shows.reduce((s, t) => s + t.videos.length, 0);
  return `${shows.length} show${shows.length === 1 ? "" : "s"} · ${n} episode${n === 1 ? "" : "s"}`;
};

export function ChannelsPage() {
  const titles = useTitles();
  const list = useChannels(titles);
  const all = useMemo(() => titles.filter((t) => t.kind === "show").sort((a, b) => a.name.localeCompare(b.name)), [titles]);
  const [edit, setEdit] = useState<Channel | "new" | null>(null);
  const [note, setNote] = useState<{ id: string; text: string } | null>(null);
  return (
    <Box sx={{ px: GUTTER, pt: { xs: 2, md: 5 }, pb: 10 }} data-testid="channels-page">
      <Typography variant="h3" sx={{ fontSize: { xs: 30, md: 44 }, mb: 1 }}>Channels</Typography>
      <Typography sx={{ color: "text.secondary", mb: 3, maxWidth: 720 }}>
        Pick a few shows and they play non-stop, in random order. Your place in each show stays as it is.
      </Typography>
      {list.map(({ c, shows }, i) => (
        <Box key={c.id} data-row data-testid="channel" sx={{ display: "flex", alignItems: "center", gap: { xs: 1, md: 2 }, flexWrap: { xs: "wrap", sm: "nowrap" }, maxWidth: 900, p: { xs: 1.5, md: 2 }, mb: 1.5, borderRadius: 3, bgcolor: "rgba(255,255,255,0.05)" }}>
          <Box sx={{ flex: 1, minWidth: 0, flexBasis: { xs: "100%", sm: 0 } }}>
            <Typography noWrap sx={{ fontWeight: 800, fontSize: { xs: 17, md: 20 } }}>{c.name}</Typography>
            <Typography noWrap sx={{ color: "text.secondary", fontSize: 14 }}>{shows.length ? `${line(shows)} · ${shows.map((t) => t.name).join(", ")}` : "None of its shows are in your library"}</Typography>
            {note?.id === c.id && <Typography data-testid="channel-note" sx={{ color: "warning.main", fontSize: 14, mt: 0.5 }}>{note.text}</Typography>}
          </Box>
          <Button data-nav data-nav-autofocus={i === 0 || undefined} data-testid="channel-play" variant="contained" startIcon={<PlayArrowRounded />} aria-label={`Play ${c.name}`}
            onClick={() => setNote(play(c, titles) ? null : { id: c.id, text: nothing() })}>Play</Button>
          <Button data-nav data-testid="channel-edit" startIcon={<EditRounded />} aria-label={`Edit ${c.name}`} onClick={() => setEdit(c)} sx={{ color: "#fff", bgcolor: "rgba(255,255,255,0.08)" }}>Edit</Button>
        </Box>
      ))}
      {all.length ? (
        <Button data-nav data-nav-autofocus={!list.length || undefined} data-testid="channel-new" variant={list.length ? "text" : "contained"} startIcon={<AddRounded />} onClick={() => setEdit("new")} sx={{ mt: 1 }}>New channel</Button>
      ) : (
        <Typography color="text.secondary" data-testid="channels-empty">Add a show first, then you can make a channel.</Typography>
      )}
      {edit && <EditChannel channel={edit === "new" ? undefined : edit} all={all} onClose={() => { setEdit(null); setNote(null); setTimeout(focusFirst, 250); }} />}
    </Box>
  );
}

function EditChannel({ channel, all, onClose }: { channel?: Channel; all: Title[]; onClose: () => void }) {
  const profile = useProfiles((s) => s.active);
  const [picked, setPicked] = useState(() => new Set(channel?.shows));
  const [name, setName] = useState(channel?.name || "");
  // The ones already in it first, as they were when this opened (they don't jump while picking).
  const rows = useMemo(() => {
    const was = new Set(channel?.shows);
    const keyed = all.map((t) => ({ t, k: showKey(t) }));
    return [...keyed.filter((x) => was.has(x.k)), ...keyed.filter((x) => !was.has(x.k))];
  }, [all]);
  const auto = autoName(rows.filter((x) => picked.has(x.k)).map((x) => x.t));
  const toggle = (k: string) => setPicked((s) => {
    const n = new Set(s);
    if (!n.delete(k)) n.add(k);
    return n;
  });
  // Named after its shows, until it's given a name of its own.
  const wasAuto = !!channel && channel.name === autoName(rows.filter((x) => channel.shows.includes(x.k)).map((x) => x.t));
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" TransitionProps={{ onEntered: () => focusFirst() }} PaperProps={{ "data-nav-layer": true, "data-testid": "channel-dialog" } as any}>
      <DialogTitle>{channel ? "Edit channel" : "New channel"}</DialogTitle>
      <DialogContent>
        <Typography color="text.secondary" sx={{ mb: 1 }}>Pick its shows:</Typography>
        <Box sx={{ mx: -1 }}>
          {rows.map(({ t, k }, i) => (
            <ListItemButton key={t.id} data-nav data-nav-autofocus={i === 0 || undefined} data-testid="channel-show" role="checkbox" aria-checked={picked.has(k)} onClick={() => toggle(k)}
              sx={{ gap: 1.5, borderRadius: 2, px: 1, "&:focus-visible": { outline: "2px solid #fff", outlineOffset: -2 } }}>
              {picked.has(k) ? <CheckBoxRounded color="primary" /> : <CheckBoxOutlineBlankRounded sx={{ opacity: 0.6 }} />}
              <Typography noWrap sx={{ flex: 1, minWidth: 0, fontWeight: 600 }}>{t.name}</Typography>
              <Typography sx={{ color: "text.secondary", fontSize: 14, flexShrink: 0 }}>{t.videos.length} episode{t.videos.length === 1 ? "" : "s"}</Typography>
            </ListItemButton>
          ))}
        </Box>
        <TextField label="Name (optional)" placeholder={auto} value={wasAuto && name === channel!.name ? "" : name} onChange={(e) => setName(e.target.value)} fullWidth sx={{ mt: 2 }}
          slotProps={{ htmlInput: { "data-nav": true, "data-testid": "channel-name", maxLength: 60 } as any, inputLabel: { shrink: true } }} />
      </DialogContent>
      <DialogActions>
        {channel && <Button data-nav data-testid="channel-delete" color="error" onClick={() => { removeChannel(profile, channel.id); onClose(); }} sx={{ mr: "auto" }}>Delete channel</Button>}
        <Button data-nav onClick={onClose}>Cancel</Button>
        <Button data-nav data-testid="channel-save" variant="contained" disabled={!picked.size}
          onClick={() => {
            const own = name.trim();
            saveChannel(profile, { id: channel?.id, name: own && !(wasAuto && own === channel!.name) ? own : auto || channel?.name || "Channel", shows: [...picked] });
            onClose();
          }}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Home: this profile's channels; pressing one starts it. */
export function ChannelsRow({ titles }: { titles: Title[] }) {
  const list = useChannels(titles).filter((x) => x.shows.length);
  if (!list.length) return null;
  return (
    <Row title="Channels" testid="row-channels">
      {list.map(({ c, shows }) => (
        <Card key={c.id} title={shows[0]} watched={false} label={c.name} sub={line(shows)} onClick={() => play(c, titles) || go({ name: "channels" })} />
      ))}
      <EditCard label="Edit channels" testid="channels-edit" onClick={() => go({ name: "channels" })} />
    </Row>
  );
}

export { ShuffleRounded as ChannelsIcon };
