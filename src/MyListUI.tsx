/** My List's button: on a title's page and in the sheet that slides up on phones. */
import { plainText } from "@core/plainError";
import { AddRounded, CheckRounded } from "@mui/icons-material";
import { Button, Typography, type SxProps } from "@mui/material";
import { useRef, useState } from "react";
import type { Title } from "./model";
import { setOnMyList, useOnMyList } from "./mylist";

export function MyListButton({ title, sx, testid = "mylist-button" }: { title: Title; sx?: SxProps; testid?: string }) {
  const on = useOnMyList(title);
  // Shows the new state at once; it goes back if saving fails. (Never disabled: the remote's focus stays on it.)
  const [want, setWant] = useState<boolean | null>(null);
  const [msg, setMsg] = useState("");
  const busy = useRef(false);
  const shown = want ?? on;
  return (
    <>
      <Button data-nav data-testid={testid} aria-pressed={shown} aria-busy={want !== null} startIcon={shown ? <CheckRounded /> : <AddRounded />}
        onClick={async () => {
          if (busy.current) return;
          busy.current = true;
          setWant(!shown);
          setMsg("");
          try {
            await setOnMyList(title, !shown);
          } catch (e: any) {
            setMsg(plainText(e));
          } finally {
            busy.current = false;
            setWant(null);
          }
        }}
        sx={{ bgcolor: "rgba(255,255,255,0.08)", color: "#fff", ...sx } as SxProps}>
        {shown ? "In My List" : "My List"}
      </Button>
      {msg && <Typography data-testid="mylist-error" sx={{ color: "warning.main", alignSelf: "center" }}>{msg}</Typography>}
    </>
  );
}
