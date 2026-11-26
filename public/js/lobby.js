/**
 * Squad pairing helpers.
 *
 * Web NFC reality check: NDEFReader reads/writes NFC *tags* (and only on Chrome for
 * Android over HTTPS). Two phones tapping each other does NOT work. So the flow is:
 * host writes the invite to a cheap NTAG sticker once; everyone taps the sticker.
 * The invite is an ordinary URL (?room=CODE), so a tapped tag also opens the app
 * directly even without this code. The 4-letter code is the universal fallback.
 */
export const nfcSupported = () => "NDEFReader" in globalThis && globalThis.isSecureContext;

export function inviteUrl(code) {
  const u = new URL(location.href);
  u.search = "";
  u.hash = "";
  u.searchParams.set("room", code);
  return u.toString();
}

/** Accepts "CHUI", "chui", or any URL carrying ?room=CHUI. Returns "CHUI" or null. */
export function parseRoom(text) {
  const s = String(text ?? "").trim();
  let raw = s;
  try { raw = new URL(s).searchParams.get("room") ?? ""; } catch { /* not a URL */ }
  raw = raw.toUpperCase();
  return /^[A-Z]{4}$/.test(raw) ? raw : null;
}

export function roomFromLocation() {
  return parseRoom(new URLSearchParams(location.search).get("room"));
}

export function clearRoomFromLocation() {
  if (new URLSearchParams(location.search).has("room")) history.replaceState(null, "", location.pathname);
}

export async function writeTag(code, signal) {
  const reader = new globalThis.NDEFReader();
  await reader.write({ records: [{ recordType: "url", data: inviteUrl(code) }] }, { signal });
}

/**
 * Starts listening for a tag. Resolves once scanning is armed; `onCode` fires per valid tag.
 * Abort `signal` to stop. Rejects on NotAllowedError (permission) or NotSupportedError.
 */
export async function scanTag(onCode, signal) {
  const reader = new globalThis.NDEFReader();
  await reader.scan({ signal });
  reader.onreading = (e) => {
    for (const rec of e.message.records) {
      if (rec.recordType !== "url" && rec.recordType !== "text") continue;
      const code = parseRoom(new TextDecoder(rec.encoding || "utf-8").decode(rec.data));
      if (code) { onCode(code); return; }
    }
  };
  signal?.addEventListener("abort", () => { reader.onreading = null; }, { once: true });
}

