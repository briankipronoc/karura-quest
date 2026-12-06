/**
 * Camera capture + vector Eco-Filter overlay (v1.5).
 * Output is a JPEG blob ready for Instagram / WhatsApp through the Web Share API
 * (download fallback on desktop).
 */

export const ECO_FILTER_PHRASES = [
  "Leave No Trace",
  "Breathing Fresh Air",
  "Protect Karura",
  "Rooted in Nature",
];

export const CAMERA_ERRORS = {
  NotAllowedError: "Camera is blocked. Allow it in your browser settings, or pick a photo instead.",
  PermissionDeniedError: "Camera is blocked. Allow it in your browser settings, or pick a photo instead.",
  NotFoundError: "No camera found. You can pick a photo instead.",
  NotReadableError: "Camera is busy in another app. Close it and try again.",
  OverconstrainedError: "This camera can't do that. Trying a simpler setup.",
};

export const cameraSupported = () =>
  typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia;

export async function startCamera(video, facingMode = "environment") {
  if (!cameraSupported()) throw Object.assign(new Error("unsupported"), { name: "NotFoundError" });
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: facingMode }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      audio: false,
    });
  } catch (e) {
    if (e?.name === "OverconstrainedError") {
      stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    } else {
      throw e;
    }
  }
  video.srcObject = stream;
  video.muted = true;
  video.setAttribute("playsinline", "");
  await video.play().catch(() => {});
  return stream;
}

export function stopCamera(stream, video) {
  try { stream?.getTracks().forEach((t) => t.stop()); } catch { /* already stopped */ }
  if (video) video.srcObject = null;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h);
}

/** Leaf-in-circle brand mark drawn with vectors (Cozy Forest palette). */
function drawLogo(ctx, cx, cy, r) {
  ctx.save();
  ctx.fillStyle = "#2d9d5c";
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#e9d8a6";
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.45, cy + r * 0.45);
  ctx.quadraticCurveTo(cx - r * 0.6, cy - r * 0.5, cx + r * 0.5, cy - r * 0.5);
  ctx.quadraticCurveTo(cx + r * 0.6, cy + r * 0.5, cx - r * 0.45, cy + r * 0.45);
  ctx.fill();
  ctx.restore();
}

/**
 * Renders the captured frame with a sleek, vector-based Eco-Filter frame
 * using the Cozy Forest palette (Mint #a7f3d0, Leaf #2d9d5c, Sand #e9d8a6, Amber #f59e0b)
 * and an empowering eco-phrase ("Leave No Trace", "Breathing Fresh Air", "Protect Karura", "Rooted in Nature").
 *
 * @param source HTMLVideoElement | HTMLImageElement | ImageBitmap
 * @param meta { junctionName, steps, timestamp(Date), coords:{lat,lng}|null, ecoPhrase?: string }
 */
export async function renderPhotoWithOverlay(source, meta = {}, maxWidth = 1080) {
  const sw = source.videoWidth || source.naturalWidth || source.width;
  const sh = source.videoHeight || source.naturalHeight || source.height;
  if (!sw || !sh) throw new Error("No image data yet");

  const scale = Math.min(1, maxWidth / sw);
  const W = Math.round(sw * scale);
  const H = Math.round(sh * scale);
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(source, 0, 0, W, H);

  const u = W / 1080;
  const pad = 38 * u;

  // 1. Subtle Warm Forest Vignette + Vector Eco-Filter Frame
  const topGrad = ctx.createLinearGradient(0, 0, 0, 190 * u);
  topGrad.addColorStop(0, "rgba(10, 20, 13, 0.72)");
  topGrad.addColorStop(1, "rgba(10, 20, 13, 0)");
  ctx.fillStyle = topGrad;
  ctx.fillRect(0, 0, W, 190 * u);

  const panelH = 260 * u;
  const botGrad = ctx.createLinearGradient(0, H - panelH * 1.35, 0, H);
  botGrad.addColorStop(0, "rgba(10, 20, 13, 0)");
  botGrad.addColorStop(1, "rgba(10, 20, 13, 0.92)");
  ctx.fillStyle = botGrad;
  ctx.fillRect(0, H - panelH * 1.35, W, panelH * 1.35);

  // Outer Mint/Leaf Vector Frame Border
  ctx.save();
  ctx.strokeStyle = "rgba(167, 243, 208, 0.55)";
  ctx.lineWidth = 4 * u;
  roundRect(ctx, 22 * u, 22 * u, W - 44 * u, H - 44 * u, 32 * u);
  ctx.stroke();

  // Corner Amber & Leaf Botanical Brackets
  const cornerLen = 42 * u;
  const inset = 34 * u;
  ctx.strokeStyle = "#f59e0b";
  ctx.lineWidth = 6 * u;
  ctx.lineCap = "round";
  const corners = [
    [inset, inset + cornerLen, inset, inset, inset + cornerLen, inset],
    [W - inset - cornerLen, inset, W - inset, inset, W - inset, inset + cornerLen],
    [inset, H - inset - cornerLen, inset, H - inset, inset + cornerLen, H - inset],
    [W - inset - cornerLen, H - inset, W - inset, H - inset, W - inset, H - inset - cornerLen],
  ];
  for (const [x1, y1, x2, y2, x3, y3] of corners) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.lineTo(x3, y3);
    ctx.stroke();
  }
  ctx.restore();

  // 2. Top Brand Mark + Empowering Eco-Filter Pill
  drawLogo(ctx, pad + 26 * u, pad + 32 * u, 24 * u);
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillStyle = "#ecfdf5";
  ctx.font = `900 ${30 * u}px Nunito, system-ui, sans-serif`;
  ctx.fillText("KARURA QUEST", pad + 62 * u, pad + 32 * u);

  const phrase =
    meta.ecoPhrase && ECO_FILTER_PHRASES.includes(meta.ecoPhrase)
      ? meta.ecoPhrase
      : ECO_FILTER_PHRASES[Math.floor(Math.random() * ECO_FILTER_PHRASES.length)];

  ctx.font = `900 ${26 * u}px Nunito, system-ui, sans-serif`;
  const pillText = `🌿 ${phrase.toUpperCase()}`;
  const pillW = ctx.measureText(pillText).width + 44 * u;
  const pillH = 50 * u;
  const pillX = W - pad - pillW;
  const pillY = pad + 7 * u;

  ctx.save();
  ctx.fillStyle = "rgba(19, 34, 22, 0.92)";
  ctx.strokeStyle = "#2d9d5c";
  ctx.lineWidth = 3 * u;
  roundRect(ctx, pillX, pillY, pillW, pillH, 25 * u);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#a7f3d0";
  ctx.textAlign = "center";
  ctx.fillText(pillText, pillX + pillW / 2, pillY + pillH / 2 + 1 * u);
  ctx.restore();

  // 3. Bottom Trail Stamp & Steps
  ctx.textAlign = "left";
  const junction = String(meta.junctionName || "Karura Forest").slice(0, 38);
  ctx.fillStyle = "#e9d8a6";
  ctx.font = `900 ${58 * u}px Nunito, system-ui, sans-serif`;
  ctx.fillText(junction, pad, H - panelH + 64 * u);

  const steps = Number.isFinite(meta.steps) ? Math.round(meta.steps).toLocaleString("en-KE") : "0";
  const when = (meta.timestamp instanceof Date ? meta.timestamp : new Date()).toLocaleString("en-KE", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Nairobi",
  });
  ctx.fillStyle = "#a7f3d0";
  ctx.font = `800 ${32 * u}px Nunito, system-ui, sans-serif`;
  ctx.fillText(`${steps} steps  ·  ${when} EAT`, pad, H - panelH + 126 * u);

  if (meta.coords && Number.isFinite(meta.coords.lat) && Number.isFinite(meta.coords.lng)) {
    ctx.fillStyle = "#f59e0b";
    ctx.font = `700 ${26 * u}px "Space Mono", ui-monospace, monospace`;
    ctx.fillText(`${meta.coords.lat.toFixed(4)}, ${meta.coords.lng.toFixed(4)}`, pad, H - panelH + 178 * u);
  }

  ctx.textAlign = "right";
  ctx.fillStyle = "#e9d8a6";
  ctx.font = `800 ${25 * u}px Nunito, system-ui, sans-serif`;
  ctx.fillText("Karura Quest · #KaruraQuest", W - pad, H - pad - 34 * u);
  ctx.fillStyle = "#a7f3d0";
  ctx.font = `700 ${21 * u}px "Space Mono", ui-monospace, monospace`;
  ctx.fillText("Free trail map → karura-quest.onrender.com", W - pad, H - pad - 4 * u);

  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("JPEG export failed"))), "image/jpeg", 0.92),
  );
}

export async function shareOrDownloadPhoto(blob, { title, text, fileName } = {}) {
  const name = fileName || `karura-quest-${Date.now()}.jpg`;
  const file = new File([blob], name, { type: "image/jpeg" });
  if (typeof navigator !== "undefined" && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ title, text, files: [file] });
      return "shared";
    } catch (e) {
      if (e?.name === "AbortError") return "cancelled";
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return "downloaded";
}
