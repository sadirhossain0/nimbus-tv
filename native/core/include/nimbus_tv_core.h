/* The Nimbus TV engine. JSON text in, JSON text out (UTF-8): {"ok": ...} or {"error": "..."}.
   Safe to call from any thread. Calls and their fields: core/src/ffi.rs. */
#ifndef NIMBUS_TV_CORE_H
#define NIMBUS_TV_CORE_H
#ifdef __cplusplus
extern "C" {
#endif
/* Free the result with nimbustv_free. Never returns NULL. */
char *nimbustv_call(const char *request);
void nimbustv_free(char *result);
#ifdef __APPLE__
/* An MTAudioProcessingTap for night mode ("night") or clear voices ("voices"). The caller owns it; NULL if there can't be one. */
const void *nimbustv_tap(const char *mode);
#endif
#ifdef __cplusplus
}
#endif
#endif
