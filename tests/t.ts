/** A tiny test helper: ok(condition, what) and eq(got, want, what); the file exits 1 if any failed. */
let failed = 0;
export function ok(c: unknown, m: string) {
  console.log(`${c ? "ok  " : "FAIL"} ${m}`);
  if (!c) failed++;
}
export function eq<T>(got: T, want: T, m: string) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  ok(g === w, g === w ? m : `${m}\n       want ${w}\n       got  ${g}`);
}
export function done() {
  if (failed) {
    console.log(`${failed} failed`);
    process.exit(1);
  }
}
