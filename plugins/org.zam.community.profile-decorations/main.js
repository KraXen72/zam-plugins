// src/profile-decorations/decorations.ts
// A transparent poster for every <video> we create: Android WebView otherwise
// paints its own gray play-button placeholder until the first frame decodes,
// which on mobile (no hover to start playback) can be never.
var BLANK_POSTER = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
var ACCOUNT_DATA_KEY = "org.zam.community.profile-decorations";
var PROFILE_FIELD_KEY = "org.zam.community.decorations";
var STORAGE_KEY = "decorations";
var MAX_FILE_BYTES = 8 * 1024 * 1024;
var SLOTS = [
  "avatarDecoration",
  "profileEffect",
  "frameTop",
  "frameBottom",
  "nameplate"
];
var IMAGE_MIMES = /* @__PURE__ */ new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/jxl",
  // Shown only through Zam's sanitizer (see DecorationStore.imageUrl).
  "image/svg+xml"
  // Browsers report animated PNG/WebP under the still-image MIME types, so
  // no extra entries are needed for the APNG test assets.
]);
var VIDEO_MIMES = /* @__PURE__ */ new Set(["video/webm"]);
var SVG_MIME = "image/svg+xml";
function isSvgMime(mime) {
  return typeof mime === "string" && mime.toLowerCase() === SVG_MIME;
}
var SLOT_LABELS = {
  avatarDecoration: "Avatar decoration",
  profileEffect: "Profile effect",
  frameTop: "Profile frame (top)",
  frameBottom: "Profile frame (bottom)",
  nameplate: "Nameplate"
};
var SLOT_HINTS = {
  avatarDecoration: "Overlays your avatar in member lists, timelines, and profiles. Square transparent PNG, GIF, WebP, AVIF, JPEG XL, or SVG.",
  profileEffect: "Animated overlay across your profile card. Transparent PNG, GIF, WebP, AVIF, JPEG XL, or SVG.",
  frameTop: "Art above your profile card.",
  frameBottom: "Art below your profile card.",
  nameplate: "Background for your rows in member lists and DMs. Image or looping WebM."
};
function slotLabel(slot) {
  return SLOT_LABELS[slot];
}
function slotHint(slot) {
  return SLOT_HINTS[slot];
}
function slotAccept(slot) {
  const images = "image/png,image/jpeg,image/gif,image/webp,image/avif,image/jxl,image/svg+xml,.avif,.jxl,.svg";
  return slot === "nameplate" ? `${images},video/webm` : images;
}
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isMxcUrl(value) {
  return typeof value === "string" && parseMxc(value) !== null;
}
function parseMxc(value) {
  if (!value.startsWith("mxc://")) return null;
  const rest = value.slice("mxc://".length);
  if (!rest || rest.includes("?") || rest.includes("#")) return null;
  const slash = rest.indexOf("/");
  if (slash <= 0 || slash === rest.length - 1) return null;
  const serverName = rest.slice(0, slash);
  const mediaId = rest.slice(slash + 1);
  if (!serverName || !mediaId) return null;
  if (mediaId.includes("/") || mediaId === "." || mediaId === ".." || serverName.includes("/")) {
    return null;
  }
  return { serverName, mediaId };
}
function mxcToHttpUrl(baseUrl, mxc, width = 0, height, method = "crop") {
  let base;
  try {
    base = new URL(baseUrl);
  } catch {
    return null;
  }
  if (base.protocol !== "http:" && base.protocol !== "https:") return null;
  const parsed = parseMxc(mxc);
  if (!parsed) return null;
  const server = encodeURIComponent(parsed.serverName);
  const media = encodeURIComponent(parsed.mediaId);
  const origin = `${base.protocol}//${base.host}`;
  if (width > 0) {
    const h3 = height ?? width;
    return `${origin}/_matrix/client/v1/media/thumbnail/${server}/${media}?width=${width}&height=${h3}&method=${method}&animated=true`;
  }
  return `${origin}/_matrix/client/v1/media/download/${server}/${media}`;
}
function fileProblem(slot, mime, size) {
  const allowed = slot === "nameplate" ? /* @__PURE__ */ new Set([...IMAGE_MIMES, ...VIDEO_MIMES]) : IMAGE_MIMES;
  if (!allowed.has(mime.toLowerCase())) {
    return slot === "nameplate" ? "Use a PNG, JPEG, GIF, WebP, AVIF, JPEG XL, SVG, or WebM file." : "Use a PNG, JPEG, GIF, WebP, AVIF, JPEG XL, or SVG file.";
  }
  if (!Number.isFinite(size) || size <= 0) return "That file looks empty.";
  if (size > MAX_FILE_BYTES)
    return `Files must be under ${MAX_FILE_BYTES / 1024 / 1024} MB.`;
  return null;
}
function sanitizeMime(mime) {
  if (typeof mime !== "string") return null;
  const lower = mime.toLowerCase();
  if (IMAGE_MIMES.has(lower) || VIDEO_MIMES.has(lower)) return lower;
  return null;
}
function sanitizeDecorationValue(value) {
  if (!isRecord(value)) return null;
  if (!isMxcUrl(value.mxc)) return null;
  const mime = sanitizeMime(value.mime);
  if (!mime) return null;
  const name = typeof value.name === "string" && value.name.trim() ? value.name.trim().slice(0, 128) : "decoration";
  const out = { mxc: value.mxc, mime, name };
  // Optional per-decoration size, as a whole percent of the avatar (Matrix
  // events reject floats). Older versions ignore it and draw at 130%.
  if (Number.isInteger(value.scalePct) && value.scalePct >= 100 && value.scalePct <= 250) {
    out.scalePct = value.scalePct;
  }
  return out;
}
function sanitizeDecorations(value) {
  const out = {};
  if (!isRecord(value)) return out;
  for (const slot of SLOTS) {
    const clean = sanitizeDecorationValue(value[slot]);
    if (!clean) continue;
    if (slot !== "nameplate" && VIDEO_MIMES.has(clean.mime)) continue;
    out[slot] = clean;
  }
  return out;
}
function sameDecorations(a, b) {
  return SLOTS.every(
    (slot) => (a[slot]?.mxc ?? null) === (b[slot]?.mxc ?? null)
  );
}
function buildProfileField(decorations) {
  const out = {};
  for (const slot of SLOTS) {
    const value = decorations[slot];
    if (value) out[slot] = { ...value };
  }
  return out;
}
function parseProfileField(value) {
  return sanitizeDecorations(value);
}
/** Escapes a value for a double-quoted CSS string, e.g. inside url("..."). */
function cssString(value) {
  return String(value).replace(/[\\"\n\r\f]/g, (ch) => `\\${ch.charCodeAt(0).toString(16)} `);
}
function isVideoValue(value) {
  return value.mime.startsWith("video/");
}

// src/profile-decorations/store.ts
var OTHERS_TTL_MS = 10 * 60 * 1e3;
/** Longest side of a hover-to-animate still; avatars show at most 160 px x 2. */
var POSTER_MAX_PX = 416;
// Video nameplate stills span a whole row or the account panel, so they keep
// more pixels than avatar stills.
var VIDEO_POSTER_MAX_PX = 1024;
var VIDEO_POSTER_TIMEOUT_MS = 15e3;
// How long to keep polling for our own set after load (see reloadOwn).
var OWN_POLL_MS = 12e4;
function unsafeClientOf(zam) {
  try {
    const client = zam.unsafe.getClient();
    if (!client || typeof client !== "object") return null;
    return client;
  } catch {
    return null;
  }
}
/**
 * PNG of a video blob's first frame, or null. Decoded off-screen from a blob:
 * URL, which loads without a user gesture. Some mobile engines stop at
 * metadata, so a tiny seek is made to force the first frame to decode.
 */
function firstFrameOf(blob) {
  const source = URL.createObjectURL(blob);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeAttribute("src");
      try {
        video.load();
      } catch {
      }
      URL.revokeObjectURL(source);
      resolve(result);
    };
    const grab = () => {
      if (settled || video.readyState < 2) return;
      const w = video.videoWidth, h3 = video.videoHeight;
      if (!w || !h3) return finish(null);
      try {
        const scale = Math.min(1, VIDEO_POSTER_MAX_PX / Math.max(w, h3));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h3 * scale));
        canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((png) => finish(png), "image/png");
      } catch {
        finish(null);
      }
    };
    const timer = setTimeout(() => finish(null), VIDEO_POSTER_TIMEOUT_MS);
    video.addEventListener("error", () => finish(null), { once: true });
    video.addEventListener("loadedmetadata", () => {
      try {
        video.currentTime = 1e-3;
      } catch {
      }
    }, { once: true });
    video.addEventListener("loadeddata", grab);
    video.addEventListener("seeked", grab);
    video.addEventListener("canplay", grab);
    video.src = source;
    video.load();
  });
}
function homeserverBaseUrl(zam) {
  const client = unsafeClientOf(zam);
  if (!client) return null;
  try {
    if (typeof client.getHomeserverUrl === "function") {
      const url = client.getHomeserverUrl();
      if (typeof url === "string" && url) return url;
    }
    if (typeof client.baseUrl === "string" && client.baseUrl) {
      return client.baseUrl;
    }
  } catch {
  }
  return null;
}
function selfUserId(zam) {
  try {
    return zam.matrix.getCurrentUserId();
  } catch {
    return null;
  }
}
/** Local cache of the own set, per account: plugin storage is shared by
 *  every account on the device. */
function ownStorageKey(zam) {
  const self = selfUserId(zam);
  return self ? `${STORAGE_KEY}:${self}` : null;
}
var DecorationStore = class {
  constructor(zam) {
    this.zam = zam;
  }
  own = {};
  others = /* @__PURE__ */ new Map();
  inflight = /* @__PURE__ */ new Map();
  extendedProfilesSupported = null;
  /** JSON of the set last written to the profile field ("" = deleted). */
  publishedSig = null;
  baseUrl = null;
  /** Host image state per mxc, see imageUrl(). */
  images = /* @__PURE__ */ new Map();
  /** Still first frames per full image URL, see posterUrl(). */
  posters = /* @__PURE__ */ new Map();
  /** Videos fetched with the session token per download URL, see videoBlobUrl(). */
  videos = /* @__PURE__ */ new Map();
  listeners = /* @__PURE__ */ new Set();
  /** The account `own` and the caches below were loaded for. */
  loadedSelf = void 0;
  /**
   * Notice an account switch (or logout) and reload: otherwise the
   * previous profile's decorations keep showing on the new profile.
   * Cheap — one id read — so paint paths call it every repaint.
   */
  syncAccount() {
    let self = null;
    try {
      self = this.zam.matrix.getCurrentUserId();
    } catch {
      self = null;
    }
    if (this.loadedSelf === void 0) {
      this.loadedSelf = self;
      return false;
    }
    if (this.loadedSelf === self) return false;
    this.loadedSelf = self;
    this.reset();
    this.loadOwn();
    this.republishOwn();
    this.emit();
    return true;
  }
  /** Reload the account's own decorations; notifies when they changed. */
  loadOwn() {
    let raw;
    try {
      raw = this.zam.matrix.getAccountData(ACCOUNT_DATA_KEY);
    } catch {
      raw = void 0;
    }
    let next = sanitizeDecorations(raw);
    const key = ownStorageKey(this.zam);
    // The local cache only stands in while account data has not arrived:
    // once it has, an empty set means flair was cleared (maybe on another
    // device) and must not come back from a stale cache.
    if (raw == null && Object.keys(next).length === 0 && key) {
      try {
        next = sanitizeDecorations(
          this.zam.storage.get(key, {})
        );
      } catch {
        next = {};
      }
    }
    if (!sameDecorations(this.own, next)) {
      this.own = next;
      this.emit();
      // Account data often lands after onload's publish ran with nothing,
      // so publish again once the real set shows up.
      this.republishOwn();
    }
    return this.own;
  }
  getOwn() {
    return { ...this.own };
  }
  /**
   * Persist one slot (or clear it with null) to local storage and account
   * data, then publish the whole set to the extended profile best-effort so
   * other plugin users can see it. Resolves with the new own set.
   */
  async saveSlot(slot, value) {
    let clean = null;
    if (value) {
      clean = sanitizeDecorationValue(value);
      if (!clean || (slot !== "nameplate" && VIDEO_MIMES.has(clean.mime))) {
        throw new Error("That decoration is not valid.");
      }
    }
    const next = { ...this.own };
    if (clean) next[slot] = clean;
    else delete next[slot];
    this.own = next;
    try {
      const key = ownStorageKey(this.zam);
      if (key) this.zam.storage.set(key, next);
    } catch {
    }
    try {
      await this.zam.matrix.setAccountData(ACCOUNT_DATA_KEY, { ...next });
    } catch (error) {
      console.warn(
        "[profile-decorations] could not sync account data",
        error
      );
    }
    await this.publishOwn(true);
    this.emit();
    return this.getOwn();
  }
  /**
   * Publish the own set to the extended profile. An empty set only removes
   * the profile field when `clearing` (the user removed their last slot):
   * an empty set at startup usually means account data has not synced yet,
   * and deleting then wiped everyone's view of the flair.
   */
  async publishOwn(clearing = false) {
    const client = unsafeClientOf(this.zam);
    if (!client) return;
    const empty = Object.keys(this.own).length === 0;
    if (empty && !clearing) return;
    const sig = empty ? "" : JSON.stringify(buildProfileField(this.own));
    if (!clearing && sig === this.publishedSig) return;
    try {
      if (typeof client.doesServerSupportExtendedProfiles === "function") {
        const supported = await client.doesServerSupportExtendedProfiles();
        this.extendedProfilesSupported = supported;
        if (!supported) return;
      }
      if (typeof client.setExtendedProfileProperty !== "function") return;
      if (empty) {
        if (typeof client.deleteExtendedProfileProperty === "function") {
          await client.deleteExtendedProfileProperty(
            PROFILE_FIELD_KEY
          );
        }
        this.publishedSig = "";
        return;
      }
      await client.setExtendedProfileProperty(
        PROFILE_FIELD_KEY,
        buildProfileField(this.own)
      );
      this.publishedSig = sig;
    } catch (error) {
      console.warn(
        "[profile-decorations] could not publish profile decorations",
        error
      );
    }
  }
  /** Republish after login; harmless when logged out. */
  republishOwn() {
    void this.publishOwn();
  }
  /** Synchronously cached decorations for a user (own data needs no fetch). */
  getCached(userId) {
    const self = selfUserId(this.zam);
    if (self && userId === self) {
      return Object.keys(this.own).length > 0 ? this.getOwn() : null;
    }
    const hit = this.others.get(userId);
    // Stale strangers still answer at once; a background refresh follows.
    if (hit && Date.now() - hit.at >= OTHERS_TTL_MS && !this.inflight.has(userId)) {
      void this.fetchUser(userId);
    }
    return hit ? { ...hit.decorations } : null;
  }
  /**
   * Fetch (and cache) another user's decorations from their extended
   * profile. Resolves with null when unsupported, unknown, or empty (a
   * failed request keeps the cached set);
   * concurrent callers share one request. Notifies when the decorations
   * differ from the cached ones. `options.force` skips a fresh cache hit.
   */
  fetchUser(userId, options = {}) {
    const self = selfUserId(this.zam);
    if (!userId || self && userId === self) {
      return Promise.resolve(
        Object.keys(this.own).length > 0 ? this.getOwn() : null
      );
    }
    const hit = this.others.get(userId);
    if (hit && !options.force && Date.now() - hit.at < OTHERS_TTL_MS) {
      return Promise.resolve({ ...hit.decorations });
    }
    const running = this.inflight.get(userId);
    if (running)
      return running.then(
        (d) => Object.keys(d).length > 0 ? { ...d } : null
      );
    const request = this.readProfileField(userId).then((found) => {
      this.inflight.delete(userId);
      const previous = this.others.get(userId)?.decorations ?? {};
      // A failed read (null) keeps the cached set rather than wiping it.
      const decorations = found ?? previous;
      this.others.set(userId, { at: Date.now(), decorations });
      if (JSON.stringify(previous) !== JSON.stringify(decorations)) this.emit();
      return decorations;
    });
    this.inflight.set(userId, request);
    return request.then(
      (d) => Object.keys(d).length > 0 ? { ...d } : null
    );
  }
  async readProfileField(userId) {
    const client = unsafeClientOf(this.zam);
    if (!client || typeof client.getExtendedProfile !== "function")
      return {};
    try {
      if (this.extendedProfilesSupported === null && typeof client.doesServerSupportExtendedProfiles === "function") {
        this.extendedProfilesSupported = await client.doesServerSupportExtendedProfiles();
      }
      if (this.extendedProfilesSupported === false) return {};
      const profile = await client.getExtendedProfile(userId);
      if (!profile || typeof profile !== "object") return {};
      const raw = profile[PROFILE_FIELD_KEY];
      if (raw === void 0) return {};
      return parseProfileField(raw);
    } catch {
      return null;
    }
  }
  /** Forget cached strangers (account switch); own data reloads on demand. */
  reset() {
    this.others.clear();
    this.inflight.clear();
    this.extendedProfilesSupported = null;
    this.publishedSig = null;
    this.baseUrl = null;
    this.images.clear();
    for (const poster of this.posters.values()) {
      if (poster.url) URL.revokeObjectURL(poster.url);
    }
    this.posters.clear();
    for (const video of this.videos.values()) {
      if (video.url) URL.revokeObjectURL(video.url);
    }
    this.videos.clear();
  }
  /**
   * HTTP URL for an mxc, for `<img>`/`<video src>`. Avatar decorations and
   * profile effects are animated and callers pass no width: their
   * `animated=true` crop thumbnails render as black silhouettes on some
   * homeservers.
   */
  httpUrl(mxc, width = 0) {
    if (!this.baseUrl) this.baseUrl = homeserverBaseUrl(this.zam);
    if (!this.baseUrl) return null;
    return mxcToHttpUrl(this.baseUrl, mxc, width);
  }
  /** Whether the host has zam.matrix.getImageUrl (Zam with the image API). */
  hasImageApi() {
    return typeof this.zam?.matrix?.getImageUrl === "function";
  }
  /**
   * Full-size URL of an image for `<img src>` and CSS `url()`. With the host
   * API it is a blob: URL the host made (JPEG XL is decoded there, which a
   * plain URL cannot be). Until the host answers this is null, and the store
   * repaints when it does. Without the API, or after the host failed to load
   * the image (retried after a minute), it is the plain authed download URL.
   * Every call also re-asks the host, so a URL the host evicted is replaced.
   */
  imageUrl(mxc, mime) {
    // An SVG is shown only as the host's blob, which Zam runs through its SVG
    // sanitizer (DOMPurify's SVG profile); never as a raw media URL.
    const svg = isSvgMime(mime);
    if (!this.hasImageApi()) return svg ? null : this.httpUrl(mxc);
    let entry = this.images.get(mxc);
    if (!entry) {
      entry = { url: null, failed: false, busy: false, retryAt: 0 };
      this.images.set(mxc, entry);
    }
    if (!entry.busy && (!entry.failed || Date.now() >= entry.retryAt)) {
      entry.busy = true;
      Promise.resolve().then(() => this.zam.matrix.getImageUrl(mxc)).then(
        (url) => {
          entry.busy = false;
          entry.failed = false;
          if (url !== entry.url) {
            entry.url = url;
            this.emit();
          }
        },
        () => {
          entry.busy = false;
          const first = !entry.failed;
          entry.failed = true;
          entry.url = null;
          entry.retryAt = Date.now() + 6e4;
          if (first) this.emit();
        }
      );
    }
    if (entry.url) return entry.url;
    return entry.failed && !svg ? this.httpUrl(mxc) : null;
  }
  /**
   * A still of the image's first frame (a PNG blob: URL), for decorations
   * that only animate on hover. Null while it is being made (the store
   * notifies when it is ready); the full image URL when no still can be made
   * (e.g. a cross-origin URL that taints the canvas), so it still shows.
   */
  posterUrl(mxc, mime) {
    const full = this.imageUrl(mxc, mime);
    if (!full) return null;
    let poster = this.posters.get(full);
    if (poster) return poster.url ?? (poster.failed ? full : null);
    poster = { url: null, failed: false };
    this.posters.set(full, poster);
    const img = new Image();
    img.decoding = "async";
    img.src = full;
    const done = (url) => {
      if (this.posters.get(full) !== poster) {
        if (url) URL.revokeObjectURL(url);
        return;
      }
      if (url) poster.url = url;
      else poster.failed = true;
      this.emit();
    };
    img.decode().then(() => {
      const scale = Math.min(1, POSTER_MAX_PX / Math.max(img.naturalWidth, img.naturalHeight, 1));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    }).then((blob) => done(blob ? URL.createObjectURL(blob) : null), () => done(null));
    return null;
  }
  /**
   * A still of a video's first frame (a PNG blob: URL), used as the poster of
   * video nameplates. Mobile WebViews neither autoplay nor preload them, so
   * without it nothing is drawn until the row is tapped. The file is fetched
   * and decoded off-screen (a blob: source loads without a user gesture).
   * Null while it is being made or when it can't be (the store notifies when
   * it is ready).
   */
  videoPosterUrl(mxc) {
    const src = this.httpUrl(mxc);
    if (!src) return null;
    const key = `video:${src}`;
    let poster = this.posters.get(key);
    if (poster && (poster.url || poster.busy || Date.now() < poster.retryAt)) {
      return poster.url;
    }
    poster = { url: null, failed: false, busy: true, retryAt: 0 };
    this.posters.set(key, poster);
    const done = (url) => {
      if (this.posters.get(key) !== poster) {
        if (url) URL.revokeObjectURL(url);
        return;
      }
      poster.busy = false;
      if (url) {
        poster.url = url;
        this.emit();
      } else {
        poster.failed = true;
        poster.retryAt = Date.now() + 6e4;
      }
    };
    this.videoBlobUrl(mxc).then(() => {
      const blob = this.videos.get(src)?.blob;
      return blob ? firstFrameOf(blob) : null;
    }).then((png) => done(png ? URL.createObjectURL(png) : null), () => done(null));
    return null;
  }
  /**
   * Fetches a video with the session token, once, and resolves its blob: URL
   * (null on failure, retried after a minute). Matrix media needs the token
   * (authenticated media, MSC3916), which a <video src> can't send: where no
   * service worker adds it (as on mobile, and some desktop clients) the plain
   * download URL is answered 401 and the video never loads.
   */
  videoBlobUrl(mxc) {
    const src = this.httpUrl(mxc);
    if (!src) return Promise.resolve(null);
    const known = this.videos.get(src);
    if (known && !(known.failed && Date.now() >= known.retryAt)) return known.promise;
    const entry = { url: null, blob: null, failed: false, retryAt: 0, promise: null };
    this.videos.set(src, entry);
    const headers = {};
    try {
      const token = unsafeClientOf(this.zam)?.getAccessToken?.();
      if (typeof token === "string" && token) headers.Authorization = `Bearer ${token}`;
    } catch {
    }
    entry.promise = fetch(src, { headers }).then((res) => res.ok ? res.blob() : null).then((blob) => {
      if (!blob || !blob.size) throw new Error("no video");
      if (this.videos.get(src) !== entry) return null;
      entry.blob = blob;
      entry.url = URL.createObjectURL(blob);
      this.emit();
      return entry.url;
    }).catch(() => {
      entry.failed = true;
      entry.retryAt = Date.now() + 6e4;
      if (this.videos.get(src) === entry) this.emit();
      return null;
    });
    return entry.promise;
  }
  /**
   * The original file of a decoration, fetched with the session token (see
   * videoBlobUrl() for why), for the Download button. Rejects on failure.
   */
  async fetchOriginal(mxc) {
    const src = this.httpUrl(mxc);
    if (!src) throw new Error("no media URL");
    const headers = {};
    try {
      const token = unsafeClientOf(this.zam)?.getAccessToken?.();
      if (typeof token === "string" && token) headers.Authorization = `Bearer ${token}`;
    } catch {
    }
    const res = await fetch(src, { headers });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    if (!blob.size) throw new Error("empty file");
    return blob;
  }
  /**
   * Source for a video nameplate: its blob: URL (see videoBlobUrl()). Null
   * while it is being fetched (the store notifies when it is ready); the
   * plain download URL if the fetch failed, for clients that add the token.
   */
  videoUrl(mxc) {
    const src = this.httpUrl(mxc);
    if (!src) return null;
    void this.videoBlobUrl(mxc);
    const entry = this.videos.get(src);
    if (entry?.url) return entry.url;
    return entry?.failed ? src : null;
  }
  /**
   * URL for a preview tile. With the image API every image is the host's
   * blob (see imageUrl()): a bare thumbnail URL in <img src> carries no
   * session token, so where no service worker adds it the tile was a 401.
   * Null until the host answers; the store repaints when it does. Without
   * the API it is the plain thumbnail. A video's is the plain download URL,
   * only authedVideo()'s fallback.
   */
  previewUrl(value, width) {
    if (isVideoValue(value)) return this.httpUrl(value.mxc, width);
    if (isSvgMime(value.mime) || this.hasImageApi()) return this.imageUrl(value.mxc, value.mime);
    return this.httpUrl(value.mxc, width);
  }
  /** Convenience for renderers: resolved URL for a slot, or null. */
  slotUrl(decorations, slot, width = 0) {
    const value = decorations[slot];
    if (!value || slot !== "nameplate" && isVideoValue(value))
      return null;
    if (isSvgMime(value.mime)) return this.imageUrl(value.mxc, value.mime);
    return this.httpUrl(value.mxc, width);
  }
  onChange(listener) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  emit() {
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch (error) {
        console.error("[profile-decorations] listener threw", error);
      }
    }
  }
};

// src/profile-decorations/accountSection.ts
var MOUNT_ATTR = "data-pd-account-mounted";
function h(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== void 0) el.textContent = text;
  return el;
}
function isProfileSection(el) {
  try {
    return el.querySelector('input[type="file"]') !== null && el.querySelector('input[maxlength="255"]') !== null;
  } catch {
    return false;
  }
}
function installAccountSection(zam, store) {
  let disposed = false;
  const disposables = [];
  let form = null;
  function mount(root) {
    if (disposed) return;
    try {
      store.syncAccount();
    } catch {
    }
    if (form && !form.isAlive()) {
      try {
        form.dispose();
      } catch {
      }
      form = null;
    }
    if (form) return;
    const profile = [...root.querySelectorAll("section")].find(
      isProfileSection
    );
    const parent = profile?.parentElement;
    if (!profile || !parent) return;
    if (parent.hasAttribute(MOUNT_ATTR)) return;
    parent.setAttribute(MOUNT_ATTR, "yes");
    form = mountForm(zam, store, (section) => profile.after(section), parent);
  }
  disposables.push(
    zam.dom.observe("section", {
      added(el) {
        mount(el.ownerDocument ?? document);
      }
    })
  );
  mount(document);
  disposables.push(
    zam.dom.observe('[data-zam-profile-card="preview"]', {
      added(card) {
        return dressCardPreview(zam, store, card);
      }
    })
  );
  return () => {
    disposed = true;
    try {
      form?.dispose();
    } catch {
    }
    form = null;
    document.querySelectorAll(`[${MOUNT_ATTR}]`).forEach((el) => {
      try {
        el.removeAttribute(MOUNT_ATTR);
      } catch {
      }
    });
    for (const disposable of disposables) {
      try {
        disposable.dispose();
      } catch {
      }
    }
    disposables.length = 0;
  };
}
/**
 * Settings → Account's "Card preview": Zam draws your card inline there and
 * leaves plugin profile sections out, so the card is dressed from here with
 * your own decorations (what is equipped right now, unsaved picks included).
 * Returns the cleanup, run when the preview leaves the page.
 */
function dressCardPreview(zam, store, card) {
  const cleanups = [];
  let alive = true;
  let frame = null;
  const paint = () => {
    if (!alive || !card.isConnected) return;
    let decorations = null;
    try {
      store.syncAccount();
      decorations = store.getOwn();
    } catch {
      decorations = null;
    }
    try {
      dressCard(zam, store, card, "", decorations, cleanups, card);
    } catch (error) {
      console.warn("[profile-decorations] could not dress the card preview", error);
    }
    makeRoom(decorations);
  };
  // In a popover a frame overhangs onto the room; inline, it would cover the
  // "Card preview" label and the field under the card, so make room for it.
  let room = null;
  let roomKey = "";
  const makeRoom = (decorations) => {
    const width = card.clientWidth;
    const scale = width > 0 ? width / FRAME_DESIGN_INNER_WIDTH : 0;
    const top = decorations?.frameTop && !isVideoValue(decorations.frameTop) ? Math.ceil(FRAME_OVERFLOW_TOP * scale) : 0;
    const bottom = decorations?.frameBottom && !isVideoValue(decorations.frameBottom) ? Math.ceil(FRAME_OVERFLOW_BOTTOM * scale) : 0;
    const side = top || bottom ? Math.ceil(FRAME_OVERFLOW_X * scale) : 0;
    const key = `${top}|${bottom}|${side}`;
    if (key === roomKey) return;
    roomKey = key;
    try {
      room?.dispose();
    } catch {
    }
    room = null;
    if (!top && !bottom) return;
    try {
      room = zam.dom.style(card, {
        "margin-top": `${top}px`,
        "margin-bottom": `${bottom}px`,
        "margin-left": `${side}px`,
        "margin-right": `${side}px`
      });
    } catch {
      room = null;
    }
  };
  const schedule = () => {
    if (!alive || frame !== null) return;
    frame = window.requestAnimationFrame(() => {
      frame = null;
      paint();
    });
  };
  const stopListening = store.onChange(schedule);
  window.addEventListener("resize", schedule);
  // The margins follow the card's width, which it may not have yet.
  const sizer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
  sizer?.observe(card);
  // Svelte re-renders the card's avatar as the draft changes; redraw if a
  // kept overlay was dropped or the avatar was replaced under it.
  const health = window.setInterval(() => {
    const kept = cleanups.dressing;
    if (kept && kept.nodes.every((node) => node.isConnected)) return;
    cleanups.dressing = null;
    paint();
  }, 2e3);
  paint();
  return () => {
    alive = false;
    try {
      stopListening();
    } catch {
    }
    window.removeEventListener("resize", schedule);
    sizer?.disconnect();
    window.clearInterval(health);
    if (frame !== null) window.cancelAnimationFrame(frame);
    clearDressing(cleanups);
    try {
      room?.dispose();
    } catch {
    }
    room = null;
  };
}
/**
 * Builds the decorations form and hands the section to `place`, which decides
 * where it goes. `parent`, when given, is the element carrying MOUNT_ATTR
 * (the Settings → Account DOM sniff); its marker is cleared on dispose.
 */
function mountForm(zam, store, place, parent) {
  const section = h("section", "zam-pd-section");
  section.append(
    h("h3", "zam-pd-title", "Profile decorations"),
    h(
      "p",
      "zam-pd-note",
      "Flair for your avatar, profile card, and member rows. Uploads go to your homeserver's media store; people running this plugin see them on servers with extended profiles, and your own decorations sync to your devices."
    )
  );
  const objectUrls = [];
  let alive = true;
  const rows = /* @__PURE__ */ new Map();
  const hooks = {
    onPreviewUrl: (url) => objectUrls.push(url),
    register: (slotKey, refs) => rows.set(slotKey, refs)
  };
  const pickers = [];
  for (const slot of SLOTS) {
    section.appendChild(buildRow(zam, store, slot, hooks));
    const picker = buildStockPicker(zam, store, rows.get(slot), hooks.onPreviewUrl, slot, slot === SLOTS[0]);
    pickers.push(picker);
    section.appendChild(picker.el);
  }
  const reloadPickers = () => {
    if (!alive) return;
    for (const picker of pickers) picker.reload();
  };
  const refreshButton = h("button", "zam-pd-stores-refresh", "Refresh decoration stores");
  refreshButton.type = "button";
  refreshButton.title = "Add more stores in this plugin's settings.";
  refreshButton.addEventListener("click", () => {
    for (const url of storeUrls(zam)) void loadStore(zam, url, true).catch(() => {
    });
    reloadPickers();
  });
  section.appendChild(refreshButton);
  // Adding or removing a store in the plugin settings rebuilds the pickers.
  let lastStores = storeUrls(zam).join("\n");
  let stopSettings = null;
  try {
    const sub = zam.settings?.onChange?.(() => {
      const next = storeUrls(zam).join("\n");
      if (next === lastStores) return;
      lastStores = next;
      reloadPickers();
    });
    stopSettings = sub ? () => sub.dispose() : null;
  } catch {
  }
  const refresh = () => {
    if (!alive) return;
    for (const [slot, refs] of rows) {
      const value = store.getOwn()[slot];
      paintPreview(refs.preview, value ?? null, store, slot);
      refs.fileName.textContent = value ? value.name : "";
      if (!refs.status.dataset.keep) refs.status.textContent = "";
    }
  };
  const stopListening = store.onChange(refresh);
  refresh();
  place(section);
  return {
    isAlive() {
      try {
        return section.isConnected;
      } catch {
        return false;
      }
    },
    dispose() {
      alive = false;
      try {
        stopListening();
      } catch {
      }
      try {
        stopSettings?.();
      } catch {
      }
      for (const url of objectUrls) {
        try {
          URL.revokeObjectURL(url);
        } catch {
        }
      }
      try {
        section.remove();
      } catch {
      }
      try {
        parent?.removeAttribute(MOUNT_ATTR);
      } catch {
      }
    }
  };
}
function buildRow(zam, store, slot, hooks) {
  const row = h("div", "zam-pd-row");
  const preview = h("div", "zam-pd-preview zam-pd-preview--empty", "\u2726");
  const meta = h("div", "zam-pd-meta");
  const fileName = h("span", "zam-pd-file");
  const status = h("p", "zam-pd-status");
  meta.append(
    h("div", "zam-pd-name", slotLabel(slot)),
    h("p", "zam-pd-hint", slotHint(slot)),
    fileName,
    status
  );
  const actions = h("div", "zam-pd-actions");
  const fileInput = document.createElement("input");
  fileInput.type = "file";
  fileInput.accept = slotAccept(slot);
  fileInput.style.display = "none";
  const change = h(
    "button",
    "zam-pd-btn zam-pd-btn--primary",
    "Upload"
  );
  change.type = "button";
  const remove = h("button", "zam-pd-btn", "Remove");
  remove.type = "button";
  actions.append(change, remove, fileInput);
  row.append(preview, meta, actions);
  hooks.register(slot, { preview, status, fileName });
  change.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (!file) return;
    void uploadFile(
      zam,
      store,
      slot,
      file,
      { preview, status, fileName },
      hooks.onPreviewUrl
    );
  });
  remove.addEventListener("click", () => {
    setStatus(status, "busy", "Removing\u2026");
    void store.saveSlot(slot, null).then(() => setStatus(status, "ok", "Removed.")).catch((error) => setStatus(status, "error", messageOf(error)));
  });
  return row;
}
/**
 * A muted looping preview <video> of a Matrix video, played from the store's
 * token-authenticated blob (see DecorationStore.videoBlobUrl); `fallback`,
 * the plain download URL, only if that fetch fails.
 */
function authedVideo(store, mxc, fallback) {
  const video = document.createElement("video");
  video.poster = BLANK_POSTER;
  video.muted = true;
  video.loop = true;
  video.playsInline = true;
  void store.videoBlobUrl(mxc).then((url) => {
    video.src = url ?? fallback;
    void video.play().catch(() => {
    });
  });
  return video;
}
function previewHttpUrl(store, value, slot) {
  const width = slot === "frameTop" || slot === "frameBottom" ? 96 : 0;
  return store.previewUrl(value, width);
}
function paintPreview(preview, value, store, slot) {
  preview.textContent = "";
  if (!value) {
    preview.classList.add("zam-pd-preview--empty");
    preview.textContent = "\u2726";
    return;
  }
  preview.classList.remove("zam-pd-preview--empty");
  const url = previewHttpUrl(store, value, slot);
  if (!url) {
    preview.textContent = "\u2026";
    return;
  }
  if (isVideoValue(value)) {
    preview.appendChild(authedVideo(store, value.mxc, url));
    return;
  }
  const img = document.createElement("img");
  img.src = url;
  img.alt = "";
  img.draggable = false;
  preview.appendChild(img);
}
function setStatus(el, kind, text) {
  el.className = `zam-pd-status zam-pd-status--${kind}`;
  el.textContent = text;
  if (kind === "busy") el.dataset.keep = "yes";
  else delete el.dataset.keep;
}
/** Uploads a file into a slot. Resolves with the mxc on success, else null. */
async function uploadFile(zam, store, slot, file, refs, onPreviewUrl, extra = {}) {
  const mime = fileMime(file);
  const problem = fileProblem(slot, mime, file.size);
  if (problem) {
    setStatus(refs.status, "error", problem);
    return null;
  }
  if (!selfUserId(zam)) {
    setStatus(refs.status, "error", "Log in before uploading decorations.");
    return null;
  }
  const kb = Math.max(1, Math.round(file.size / 1024));
  setStatus(refs.status, "busy", `Uploading\u2026 (${kb} KB)`);
  refs.fileName.textContent = file.name || "";
  if (isSvgMime(mime)) {
    // The picked file is unsanitized; the preview appears once it is uploaded
    // and Zam has sanitized it.
    refs.preview.textContent = "\u2026";
  } else {
    const localUrl = URL.createObjectURL(file);
    onPreviewUrl(localUrl);
    paintLocalPreview(refs.preview, mime, localUrl);
  }
  try {
    const { mxcUrl } = await zam.matrix.uploadMedia(file, {
      name: file.name || `${slot}${guessExtension(mime)}`,
      type: mime
    });
    await store.saveSlot(slot, {
      mxc: mxcUrl,
      mime,
      // A generic label: the local filename is not published.
      name: SLOT_LABELS[slot] ?? "decoration",
      ...extra
    });
    setStatus(
      refs.status,
      "ok",
      "Saved \u2014 showing everywhere for people with this plugin."
    );
    return mxcUrl;
  } catch (error) {
    setStatus(refs.status, "error", messageOf(error, "Upload failed."));
    return null;
  }
}

// STORES. A decoration store is a JSON index of decorations hosted anywhere
// over https, e.g. a folder in a GitHub repo; the official one is
// decorations/ in this plugin's repo, and people add others in the plugin's
// settings. The format is in decorations/README.md. Every file is checked
// against the size and SHA-256 in its index before it is uploaded, and goes
// through the same type and size rules as a file you pick yourself.
var OFFICIAL_STORE_URL = "https://raw.githubusercontent.com/az4521/zam-plugins/main/decorations/index.json";
var STORES_SETTING_KEY = "stores";
var STORE_CACHE_MS = 6 * 60 * 60 * 1e3;
var MAX_STORES = 16;
var MAX_STORE_ITEMS = 500;
var MAX_STORE_INDEX_BYTES = 512 * 1024;
var MAX_THUMB_BYTES = 256 * 1024;
var STORE_ITEM_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
var SHA256_HEX = /^[0-9a-f]{64}$/;
var THUMB_TYPES = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
function httpsUrl(value, base) {
  try {
    const url = new URL(value, base);
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}
function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
/** Index URLs to show: the official store, then the user's (https only). */
function storeUrls(zam) {
  const urls = [OFFICIAL_STORE_URL];
  let rows = [];
  try {
    rows = zam.settings?.get?.(STORES_SETTING_KEY, []) ?? [];
  } catch {
  }
  if (!Array.isArray(rows)) return urls;
  for (const row of rows) {
    const url = isRecord(row) && typeof row.url === "string" ? httpsUrl(row.url.trim()) : null;
    if (url && !urls.includes(url) && urls.length < MAX_STORES) urls.push(url);
  }
  return urls;
}
/** GETs a URL without cookies or referrer, refusing bodies over maxBytes. */
async function fetchCapped(url, maxBytes) {
  const res = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) throw new Error("File is too large.");
  const buf = await res.arrayBuffer();
  if (buf.byteLength > maxBytes) throw new Error("File is too large.");
  return buf;
}
async function sha256Hex(buf) {
  if (!globalThis.crypto?.subtle) throw new Error("Can't check store files here (no WebCrypto).");
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
function shortHash(text) {
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) hash = (hash * 33 ^ text.charCodeAt(i)) >>> 0;
  return hash.toString(36);
}
/** A store index, checked. Items that break a rule are left out. */
function parseStoreIndex(raw, indexUrl) {
  if (!isRecord(raw) || raw.format !== 1 || !Array.isArray(raw.items)) {
    throw new Error("Not a decoration store index.");
  }
  const official = indexUrl === OFFICIAL_STORE_URL;
  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 64) : hostOf(indexUrl);
  const items = [];
  const seen = /* @__PURE__ */ new Set();
  for (const it of raw.items.slice(0, MAX_STORE_ITEMS)) {
    if (!isRecord(it)) continue;
    const { id, slot } = it;
    if (typeof id !== "string" || !STORE_ITEM_ID.test(id) || seen.has(id)) continue;
    if (!SLOTS.includes(slot)) continue;
    const mime = sanitizeMime(it.mime);
    if (!mime || fileProblem(slot, mime, it.size)) continue;
    if (typeof it.sha256 !== "string" || !SHA256_HEX.test(it.sha256)) continue;
    const fileUrl = typeof it.file === "string" ? httpsUrl(it.file, indexUrl) : null;
    if (!fileUrl) continue;
    const thumbUrl = typeof it.thumb === "string" ? httpsUrl(it.thumb, indexUrl) : null;
    const thumbSha = typeof it.thumbSha256 === "string" && SHA256_HEX.test(it.thumbSha256) ? it.thumbSha256 : null;
    // Clamped to the range the readers accept (sanitizeDecorationValue).
    const scalePct = typeof it.scalePct === "number" && Number.isFinite(it.scalePct) ? Math.min(250, Math.max(100, Math.round(it.scalePct))) : void 0;
    seen.add(id);
    items.push({
      id,
      name: typeof it.name === "string" && it.name.trim() ? it.name.trim().slice(0, 64) : id,
      slot,
      mime,
      rev: Number.isInteger(it.rev) && it.rev > 0 ? it.rev : 1,
      size: it.size,
      sha256: it.sha256,
      fileUrl,
      thumbUrl,
      thumbSha,
      scalePct,
      // The official store keeps the built-in key, so picks made when these
      // shipped with the plugin reuse their upload.
      keyPart: official ? id : `${shortHash(indexUrl)}:${id}`
    });
  }
  return { url: indexUrl, name, official, items };
}
// Index URL -> the pending or finished load, shared by every slot's picker.
var storeLoads = /* @__PURE__ */ new Map();
/**
 * Loads a store's index: the copy kept in plugin storage while it is under
 * STORE_CACHE_MS old (unless forced), else the network, falling back to the
 * kept copy however old when the store can't be reached.
 */
function loadStore(zam, url, force = false) {
  const pending = storeLoads.get(url);
  if (pending && !force) return pending;
  const load = (async () => {
    const cacheKey = `store-index:${url}`;
    let cached = null;
    try {
      cached = zam.storage.get(cacheKey, null);
    } catch {
    }
    const fresh = isRecord(cached) && typeof cached.at === "number" && Date.now() - cached.at < STORE_CACHE_MS;
    if (fresh && !force) {
      try {
        return parseStoreIndex(cached.index, url);
      } catch {
      }
    }
    try {
      const buf = await fetchCapped(url, MAX_STORE_INDEX_BYTES);
      const raw = JSON.parse(new TextDecoder().decode(buf));
      const parsed = parseStoreIndex(raw, url);
      try {
        zam.storage.set(cacheKey, { at: Date.now(), index: raw });
      } catch {
      }
      return parsed;
    } catch (error) {
      if (isRecord(cached)) {
        try {
          return parseStoreIndex(cached.index, url);
        } catch {
        }
      }
      throw error;
    }
  })();
  storeLoads.set(url, load);
  load.catch(() => {
    if (storeLoads.get(url) === load) storeLoads.delete(url);
  });
  return load;
}
// Thumbnail URL + hash -> a blob: URL of it (raster only), or null.
var storeThumbs = /* @__PURE__ */ new Map();
function storeThumb(item) {
  if (!item.thumbUrl) return Promise.resolve(null);
  const key = `${item.thumbUrl}#${item.thumbSha ?? ""}`;
  let thumb = storeThumbs.get(key);
  if (!thumb) {
    thumb = (async () => {
      const ext = /\.([a-z]+)$/.exec(new URL(item.thumbUrl).pathname.toLowerCase())?.[1];
      const type = ext ? THUMB_TYPES[ext] : void 0;
      if (!type) return null;
      const buf = await fetchCapped(item.thumbUrl, MAX_THUMB_BYTES);
      if (item.thumbSha && await sha256Hex(buf) !== item.thumbSha) return null;
      return URL.createObjectURL(new Blob([buf], { type }));
    })().catch(() => null);
    storeThumbs.set(key, thumb);
  }
  return thumb;
}
/** A store item's file, refused unless it matches its index entry. */
async function storeItemBlob(item) {
  const buf = await fetchCapped(item.fileUrl, MAX_FILE_BYTES);
  if (buf.byteLength !== item.size || await sha256Hex(buf) !== item.sha256) {
    throw new Error("That decoration's file doesn't match its store listing.");
  }
  return new Blob([buf], { type: item.mime });
}

// A store item in the shape the picker and applyStock use.
function storePickerItem(item) {
  return {
    name: item.name,
    slot: item.slot,
    mime: item.mime,
    keyPart: item.keyPart,
    rev: item.rev,
    fileName: `${item.id}${guessExtension(item.mime)}`,
    scalePct: item.scalePct,
    thumb: () => storeThumb(item),
    blob: () => storeItemBlob(item)
  };
}
function stockStorageKey(zam, item) {
  return `stock-mxc:${selfUserId(zam) ?? ""}:${item.keyPart}:v${item.rev}`;
}

/**
 * The "Or pick one:" strip under a slot's row: one group per store with
 * something for this slot, in store order. A pick that was
 * uploaded before reuses its remembered mxc; otherwise it is uploaded through
 * the same path as a file upload. reload() rebuilds it from storeLoads (the
 * form refreshes those first when asked to).
 */
function buildStockPicker(zam, store, refs, onPreviewUrl, slot, showErrors) {
  const wrap = h("div", "zam-pd-stock-picker");
  const buttons = /* @__PURE__ */ new Set();
  let busy = false;
  let generation = 0;
  const setBusy = (next) => {
    busy = next;
    for (const button of buttons) button.disabled = next;
  };
  const group = (label, items) => {
    const el = h("div", "zam-pd-stock");
    if (label) el.appendChild(h("span", "zam-pd-stock-label", label));
    for (const item of items) {
      const button = h("button", "zam-pd-stock-btn");
      button.type = "button";
      button.title = item.name;
      button.disabled = busy;
      const img = document.createElement("img");
      img.alt = item.name;
      img.draggable = false;
      img.width = 40;
      img.height = 40;
      button.appendChild(img);
      void item.thumb().then((src) => {
        if (src) img.src = src;
        else button.replaceChildren(h("span", "zam-pd-stock-text", item.name));
      });
      buttons.add(button);
      button.addEventListener("click", () => {
        if (busy) return;
        setBusy(true);
        void applyStock(zam, store, item, refs, onPreviewUrl).finally(() => setBusy(false));
      });
      el.appendChild(button);
    }
    return el;
  };
  const show = () => {
    wrap.hidden = wrap.querySelector(".zam-pd-stock") === null && wrap.querySelector(".zam-pd-stock-error") === null;
  };
  const reload = () => {
    const gen = ++generation;
    wrap.replaceChildren(h("span", "zam-pd-stock-label", "Or pick one:"));
    buttons.clear();
    show();
    for (const url of storeUrls(zam)) {
      // A placeholder per store keeps them in order however they arrive.
      const spot = document.createElement("div");
      wrap.appendChild(spot);
      loadStore(zam, url).then(
        (found) => {
          if (gen !== generation) return;
          const items = found.items.filter((item) => item.slot === slot).map(storePickerItem);
          if (items.length === 0) return;
          const label = found.official ? found.name : `${found.name} · ${hostOf(url)} (third-party store, not reviewed)`;
          spot.replaceWith(group(label, items));
          show();
        },
        (error) => {
          if (gen !== generation || !showErrors) return;
          spot.replaceWith(h("p", "zam-pd-stock-error", `Couldn't load the store at ${hostOf(url)}: ${messageOf(error, "unknown error")}`));
          show();
        }
      );
    }
  };
  reload();
  return { el: wrap, reload };
}

function stockExtra(item) {
  return item.scalePct ? { scalePct: item.scalePct } : {};
}
async function applyStock(zam, store, item, refs, onPreviewUrl) {
  const key = stockStorageKey(zam, item);
  try {
    const cached = zam.storage.get(key, null);
    if (typeof cached === "string" && isMxcUrl(cached)) {
      setStatus(refs.status, "busy", "Applying\u2026");
      await store.saveSlot(item.slot, {
        mxc: cached,
        mime: item.mime,
        name: item.name,
        ...stockExtra(item)
      });
      setStatus(refs.status, "ok", "Saved \u2014 showing everywhere for people with this plugin.");
      return;
    }
    setStatus(refs.status, "busy", "Preparing\u2026");
    const blob = await item.blob();
    const file = new File([blob], item.fileName, { type: item.mime });
    const mxcUrl = await uploadFile(zam, store, item.slot, file, refs, onPreviewUrl, stockExtra(item));
    if (mxcUrl) zam.storage.set(key, mxcUrl);
  } catch (error) {
    setStatus(refs.status, "error", messageOf(error, "Could not apply that decoration."));
  }
}
function paintLocalPreview(preview, mime, url) {
  preview.textContent = "";
  preview.classList.remove("zam-pd-preview--empty");
  if (mime.toLowerCase().startsWith("video/")) {
    const video = document.createElement("video");
    video.poster = BLANK_POSTER;
    video.src = url;
    video.muted = true;
    video.loop = true;
    video.playsInline = true;
    void video.play().catch(() => {
    });
    preview.appendChild(video);
    return;
  }
  const img = document.createElement("img");
  img.src = url;
  img.alt = "";
  img.draggable = false;
  preview.appendChild(img);
}
/** A file's MIME type. Browsers that can't decode JPEG XL (or, older ones,
 *  AVIF) report an empty type, so fall back to the extension. */
function fileMime(file) {
  const type = (file.type || "").toLowerCase();
  if (type) return type;
  const name = (file.name || "").toLowerCase();
  if (name.endsWith(".jxl")) return "image/jxl";
  if (name.endsWith(".avif")) return "image/avif";
  if (name.endsWith(".svg")) return SVG_MIME;
  return "";
}
function guessExtension(mime) {
  switch (mime.toLowerCase()) {
    case "image/png":
      return ".png";
    case "image/jpeg":
      return ".jpg";
    case "image/gif":
      return ".gif";
    case "image/webp":
      return ".webp";
    case "image/avif":
      return ".avif";
    case "image/jxl":
      return ".jxl";
    case "image/svg+xml":
      return ".svg";
    case "video/webm":
      return ".webm";
    default:
      return "";
  }
}
function messageOf(error, fallback = "Something went wrong.") {
  if (error instanceof Error && error.message) {
    return error.message.length > 160 ? `${error.message.slice(0, 160)}\u2026` : error.message;
  }
  return fallback;
}

// src/profile-decorations/overlays.ts
// Zam's Avatar renders an <img class="object-cover"> when the user has a
// picture, and a <span class="initials-glyph"> (their initials) when not.
// Both sit in the same square overflow-hidden box, so either one anchors the
// decoration; matching only images left picture-less users undecorated.
var AVATAR_GLYPH = "span.initials-glyph";
var AVATAR_SELECTOR = ['[data-zam-region="timeline"] [data-sender]', "[data-user-id]", '[data-zam-region="app"]', ".fixed.inset-0.isolate"].flatMap((scope) => [`${scope} img`, `${scope} ${AVATAR_GLYPH}`]).join(", ");
var MEMBER_ROW_SELECTOR = '[data-zam-region="member-list"] [data-user-id]';
var DM_ROW_SELECTOR = '[data-zam-region="room-list"] [data-room-id]';
var AVATAR_DECOR_SCALE = 1.3;
var AVATAR_BOX_MIN_PX = 12;
var AVATAR_BOX_MAX_PX = 160;
function rowUserId(el) {
  try {
    const userRow = el.closest("[data-user-id]");
    const id = userRow?.getAttribute("data-user-id");
    if (id) return id;
    const senderRow = el.closest("[data-sender]");
    return senderRow?.getAttribute("data-sender") ?? null;
  } catch {
    return null;
  }
}
function isOwnOverlay(el) {
  try {
    return el.closest("[data-pd-avatar],[data-pd-effect],[data-pd-frame]") !== null;
  } catch {
    return false;
  }
}
function avatarBoxOf(img) {
  try {
    const isPicture = img instanceof HTMLImageElement && img.classList.contains("object-cover");
    if (!isPicture && !img.matches(AVATAR_GLYPH)) return null;
    const box = img.parentElement;
    if (!box) return null;
    const tag = box.tagName.toLowerCase();
    if (tag !== "div" && tag !== "span") return null;
    if (!box.classList.contains("overflow-hidden")) return null;
    const width = Number.parseFloat(box.style.width);
    const height = Number.parseFloat(box.style.height);
    if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
    if (Math.abs(width - height) > 1) return null;
    if (width < AVATAR_BOX_MIN_PX || width > AVATAR_BOX_MAX_PX) return null;
    return box;
  } catch {
    return null;
  }
}
function isTimelineAvatar(img) {
  try {
    return img.closest('[data-zam-region="timeline"]') !== null;
  } catch {
    return false;
  }
}
function isRowAuthorAvatar(img, box) {
  try {
    if (img.closest("[data-receipt-key]")) return false;
    const anchor = box.parentElement;
    if (!anchor || anchor.tagName.toLowerCase() !== "button") return false;
    // Ignore the plugin's own overlay, or repaints would count it as a
    // second child and drop the decoration.
    if ([...anchor.children].filter((c) => !c.hasAttribute("data-pd-avatar")).length !== 1) return false;
    const size = Number.parseFloat(box.style.width);
    if (!Number.isFinite(size) || size < 32) return false;
    return true;
  } catch {
    return false;
  }
}
var NOT_FOOTER_SELECTOR = ["[data-chat-area]", ...["room-header", "timeline", "composer", "member-list", "call"].map((r) => `[data-zam-region="${r}"]`)].join(",");
function isFooterAvatar(img, box) {
  try {
    if (isTimelineAvatar(img)) return false;
    if (img.closest("[data-user-id],[data-room-id]")) return false;
    // The account menu's avatars sit in buttons too, but its rows aren't
    // the account panel: no nameplate there.
    if (img.closest(".fixed.inset-0.isolate")) return false;
    // A DM's room header has the peer's avatar in a positioned button too;
    // taken for the account panel, it put the nameplate behind the whole chat.
    if (img.closest(NOT_FOOTER_SELECTOR)) return false;
    const anchor = box.parentElement;
    if (!anchor || anchor.tagName.toLowerCase() !== "button") return false;
    return window.getComputedStyle(anchor).position !== "static";
  } catch {
    return false;
  }
}
function footerPanelOf(box) {
  try {
    const panel = box.parentElement?.parentElement?.parentElement ?? null;
    if (!panel || panel.tagName.toLowerCase() !== "div") return null;
    // The account panel is a small bar: never a wrapper around (or itself)
    // one of Zam's regions.
    if (panel.matches("[data-zam-region]") || panel.querySelector("[data-zam-region]")) return null;
    return panel;
  } catch {
    return null;
  }
}
function decorationScale(value) {
  return value?.scalePct ? value.scalePct / 100 : AVATAR_DECOR_SCALE;
}
function measureAvatarOverlay(box, anchor, scale = AVATAR_DECOR_SCALE) {
  const boxRect = box.getBoundingClientRect();
  const anchorRect = anchor.getBoundingClientRect();
  const anchorStyle = window.getComputedStyle(anchor);
  const borderLeft = Number.parseFloat(anchorStyle.borderLeftWidth) || 0;
  const borderTop = Number.parseFloat(anchorStyle.borderTopWidth) || 0;
  const x = boxRect.left - anchorRect.left - borderLeft;
  const y = boxRect.top - anchorRect.top - borderTop;
  const width = boxRect.width * scale;
  const height = boxRect.height * scale;
  return { left: `${x - (width - boxRect.width) / 2}px`, top: `${y - (height - boxRect.height) / 2}px`, width: `${width}px`, height: `${height}px` };
}
function applyAvatarOverlay(overlay, pos) {
  // Unchanged values are skipped so a repaint doesn't dirty the style.
  for (const prop of ["left", "top", "width", "height"]) {
    if (overlay.style[prop] !== pos[prop]) overlay.style[prop] = pos[prop];
  }
}
function placeAvatarOverlay(overlay, box, anchor, scale = AVATAR_DECOR_SCALE) {
  const boxRect = box.getBoundingClientRect();
  const anchorRect = anchor.getBoundingClientRect();
  const anchorStyle = window.getComputedStyle(anchor);
  const borderLeft = Number.parseFloat(anchorStyle.borderLeftWidth) || 0;
  const borderTop = Number.parseFloat(anchorStyle.borderTopWidth) || 0;
  const x = boxRect.left - anchorRect.left - borderLeft;
  const y = boxRect.top - anchorRect.top - borderTop;
  const width = boxRect.width * scale;
  const height = boxRect.height * scale;
  overlay.style.left = `${x - (width - boxRect.width) / 2}px`;
  overlay.style.top = `${y - (height - boxRect.height) / 2}px`;
  overlay.style.width = `${width}px`;
  overlay.style.height = `${height}px`;
}
function installOverlays(zam, store) {
  let disposed = false;
  // The "Always animate" plugin setting: decorations and video nameplates
  // play all the time instead of only while their row is hovered.
  const alwaysAnimate = () => alwaysAnimateOn(zam);
  let frame = null;
  const disposables = [];
  const avatars = /* @__PURE__ */ new Map();
  // Avatar -> resolver, for avatars whose user isn't known yet.
  const unresolvedAvatars = /* @__PURE__ */ new Map();
  const memberRows = /* @__PURE__ */ new Map();
  const dmRows = /* @__PURE__ */ new Map();
  const footerAvatars = /* @__PURE__ */ new Map();
  const armedDims = /* @__PURE__ */ new Map();
  // Element -> applied inline styles, keyed by the property names. Applying
  // the same values again is a no-op: repaints used to stack a new style
  // handle (here and in Zam) on every row on every repaint.
  const inlineStyles = /* @__PURE__ */ new Map();
  const trackStyle = (el, props) => {
    let applied = inlineStyles.get(el);
    if (!applied) {
      applied = /* @__PURE__ */ new Map();
      inlineStyles.set(el, applied);
    }
    const key = Object.keys(props).sort().join(",");
    const sig = JSON.stringify(props);
    const prev = applied.get(key);
    if (prev && prev.sig === sig) return;
    if (prev) {
      try {
        prev.handle.dispose();
      } catch {
      }
    }
    try {
      applied.set(key, { sig, handle: zam.dom.style(el, props) });
    } catch {
      applied.delete(key);
    }
  };
  /** Positions with "relative" once, without a style read on every repaint. */
  const positioned = /* @__PURE__ */ new WeakSet();
  const ensurePositioned = (el) => {
    if (positioned.has(el)) return;
    positioned.add(el);
    try {
      if (window.getComputedStyle(el).position === "static") trackStyle(el, { position: "relative" });
    } catch {
    }
  };
  // Row -> the children lifted above its video nameplate (liftRowChildren).
  const liftedChildren = /* @__PURE__ */ new Map();
  const unliftRowChildren = (row) => {
    const kids = liftedChildren.get(row);
    if (!kids) return;
    liftedChildren.delete(row);
    for (const kid of kids) clearStyles(kid);
  };
  const clearStyles = (el) => {
    disarmVideoHover(el);
    if (el.hasAttribute?.("data-pd-np")) {
      el.removeAttribute("data-pd-np");
      unmarkNameplateText(el);
    }
    unliftRowChildren(el);
    positioned.delete(el);
    const applied = inlineStyles.get(el);
    if (!applied) return;
    inlineStyles.delete(el);
    for (const { handle } of [...applied.values()].reverse()) {
      try {
        handle.dispose();
      } catch {
      }
    }
  };
  // Avatar overlays are measured in one batch: all reads, then all writes.
  // Measuring each avatar right after positioning the previous one forced a
  // full layout per decorated avatar on every repaint.
  const placements = /* @__PURE__ */ new Map();
  let placeFrame = null;
  const flushPlacements = () => {
    if (placeFrame !== null) {
      window.cancelAnimationFrame(placeFrame);
      placeFrame = null;
    }
    const jobs = [...placements.values()];
    placements.clear();
    const measured = [];
    for (const job of jobs) {
      if (!job.overlay.isConnected) continue;
      try {
        measured.push([job, measureAvatarOverlay(job.box, job.anchor, job.scale)]);
      } catch {
      }
    }
    for (const [job, pos] of measured) applyAvatarOverlay(job.overlay, pos);
  };
  // Last placement job per avatar box and anchor, so a resize re-places it.
  // Side panels resize call tiles without a window "resize" event.
  const lastPlacement = new WeakMap();
  const observedSizes = new WeakSet();
  let resizeObserver = null;
  const onAvatarResize = (entries) => {
    for (const entry of entries) {
      const job = lastPlacement.get(entry.target);
      if (!job || !job.overlay.isConnected) {
        try {
          resizeObserver?.unobserve(entry.target);
        } catch {
        }
        continue;
      }
      queuePlacement(job.overlay, job.box, job.anchor, job.scale);
    }
  };
  const observeSize = (el) => {
    if (observedSizes.has(el)) return;
    observedSizes.add(el);
    try {
      if (!resizeObserver && typeof ResizeObserver === "function") resizeObserver = new ResizeObserver(onAvatarResize);
      resizeObserver?.observe(el);
    } catch {
    }
  };
  const queuePlacement = (overlay, box, anchor, scale) => {
    const job = { overlay, box, anchor, scale };
    placements.set(overlay, job);
    lastPlacement.set(box, job);
    lastPlacement.set(anchor, job);
    observeSize(box);
    observeSize(anchor);
    if (placeFrame === null && !disposed) {
      placeFrame = window.requestAnimationFrame(() => {
        placeFrame = null;
        flushPlacements();
      });
    }
  };
  const schedule = () => {
    if (disposed || frame !== null) return;
    frame = window.requestAnimationFrame(() => {
      frame = null;
      try {
        repaintAll();
      } catch (error) {
        console.warn("[profile-decorations] could not repaint", error);
      }
    });
  };
  function hoverTargetOf(img, anchor) {
    try {
      return footerAvatars.get(img) ?? img.closest("[data-user-id],[data-room-id]") ?? img.closest("[data-sender]") ?? anchor;
    } catch {
      return anchor;
    }
  }
  // Target element -> its listeners. One pair per row or message, looking up
  // the overlays inside it when the pointer arrives, so removing an overlay
  // needs no cleanup; pairs on detached elements are dropped each repaint
  // and all of them on unload.
  const avatarHover = /* @__PURE__ */ new Map();
  function swapAvatarOverlays(target, animate) {
    let overlays = [];
    try {
      overlays = target.querySelectorAll("[data-pd-avatar]");
    } catch {
      return;
    }
    // "Always animate" is an explicit opt-in and wins; otherwise reduced
    // motion keeps list avatars on their first frame, hover or not.
    if (alwaysAnimate()) animate = true;
    else if (prefersReducedMotion()) animate = false;
    for (const overlay of overlays) {
      const next = animate ? overlay.dataset.pdAnim : overlay.dataset.pdPoster;
      if (next && overlay.getAttribute("src") !== next) overlay.src = next;
    }
  }
  /** Arms hover on `target` once; returns whether it is hovered now. */
  function hoverArmedAvatar(target) {
    let entry = avatarHover.get(target);
    if (!entry) {
      entry = { hovered: false };
      entry.enter = () => {
        entry.hovered = true;
        swapAvatarOverlays(target, true);
      };
      entry.leave = () => {
        entry.hovered = false;
        swapAvatarOverlays(target, false);
      };
      target.addEventListener("mouseenter", entry.enter);
      target.addEventListener("mouseleave", entry.leave);
      avatarHover.set(target, entry);
      try {
        entry.hovered = target.matches(":hover");
      } catch {
      }
    }
    return entry.hovered;
  }
  function pruneAvatarHover(all = false) {
    for (const [target, entry] of avatarHover) {
      if (!all && target.isConnected) continue;
      target.removeEventListener("mouseenter", entry.enter);
      target.removeEventListener("mouseleave", entry.leave);
      avatarHover.delete(target);
    }
  }
  function paintAvatar(img, trackedUserId) {
    const box = avatarBoxOf(img);
    if (box && isTimelineAvatar(img) && !isRowAuthorAvatar(img, box)) {
      box.parentElement?.querySelector(":scope > [data-pd-avatar]")?.remove();
      return;
    }
    const anchor = box?.parentElement ?? null;
    const existing = anchor?.querySelector(":scope > [data-pd-avatar]");
    const userId = rowUserId(img) ?? trackedUserId;
    const decorations = box && anchor ? store.getCached(userId) : null;
    const deco = decorations?.avatarDecoration;
    const url = deco ? store.imageUrl(deco.mxc, deco.mime) : null;
    // Like Discord, a decoration outside the profile card rests on its first
    // frame and animates only while its row or message is hovered.
    const hoverEl = anchor ? hoverTargetOf(img, anchor) : null;
    const hovered = hoverEl && url ? alwaysAnimate() || !prefersReducedMotion() && hoverArmedAvatar(hoverEl) : false;
    const poster = deco && url && !hovered ? store.posterUrl(deco.mxc, deco.mime) : url;
    if (!box || !anchor || !url || !poster) {
      if (existing) existing.remove();
      return;
    }
    ensurePositioned(anchor);
    let overlay;
    if (existing instanceof HTMLImageElement) {
      overlay = existing;
    } else {
      if (existing) existing.remove();
      overlay = document.createElement("img");
      overlay.setAttribute("data-pd-avatar", "yes");
      overlay.className = "zam-pd-avatar";
      overlay.alt = "";
      overlay.draggable = false;
      // Directly after the avatar box: positioned, it paints over the box,
      // and later siblings (presence dot, buttons) still paint over it.
      box.after(overlay);
    }
    overlay.dataset.pdAnim = url;
    overlay.dataset.pdPoster = poster;
    const shown = hovered ? url : poster;
    if (overlay.getAttribute("src") !== shown) overlay.src = shown;
    try {
      overlay.dataset.pdSrc = shown;
    } catch {
    }
    queuePlacement(overlay, box, anchor, decorationScale(decorations.avatarDecoration));
  }
  // Text over a nameplate gets a backing box in the theme's background
  // colour (see the [data-pd-np-text] rule): its own text-holding elements,
  // not the avatar and not badges that paint their own background.
  function markNameplateText(row) {
    let walker;
    try {
      walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    } catch {
      return;
    }
    const seen = /* @__PURE__ */ new Set();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.nodeValue?.trim()) continue;
      const el = node.parentElement;
      if (!el || el === row || seen.has(el)) continue;
      seen.add(el);
      if (el.hasAttribute("data-pd-np-text")) continue;
      if (el.closest("[data-pd-avatar],[data-pd-nameplate-video]")) continue;
      let bg = "";
      try {
        bg = window.getComputedStyle(el).backgroundColor;
      } catch {
      }
      if (bg && bg !== "transparent" && !/rgba\(.*,\s*0\)$/.test(bg)) continue;
      el.setAttribute("data-pd-np-text", "");
    }
    // Name over preview: the name box's bottom corners and the preview
    // box's top-start corner are square, so the two read as one shape.
    const marked = row.querySelectorAll("[data-pd-np-text]");
    marked.forEach((t, i) => {
      const role = marked.length < 2 ? "" : i === 0 ? "top" : i === 1 ? "next" : "";
      if (t.getAttribute("data-pd-np-text") !== role) t.setAttribute("data-pd-np-text", role);
    });
  }
  function unmarkNameplateText(row) {
    row.querySelectorAll("[data-pd-np-text]").forEach((t) => {
      t.removeAttribute("data-pd-np-text");
    });
  }
  function nameplateUrl(decorations) {
    const plate = decorations?.nameplate;
    if (!plate || isVideoValue(plate)) return null;
    return store.imageUrl(plate.mxc, plate.mime);
  }
  // The video nameplate is absolutely positioned and prepended, so it paints
  // above every static sibling in the row (the name, the settings button,
  // plain text). Positioned elements paint in DOM order and the video is
  // first, so making those siblings positioned too puts them back on top.
  // Reverted with the row (clearStyles / unliftRowChildren).
  // Video nameplates (often WebM with alpha, which no GPU decoder handles)
  // were decoded in software for every row at once, all the time. They now
  // rest on their first frame and play only while that row is hovered.
  const hoverArmed = /* @__PURE__ */ new Map();
  function armVideoHover(row, video) {
    hoverArmed.get(row)?.();
    const play = () => {
      if (document.hidden || prefersReducedMotion() && !alwaysAnimate()) return;
      void video.play().catch(() => {
      });
    };
    const stop = () => {
      try {
        video.pause();
      } catch {
      }
    };
    const pause = () => {
      if (!alwaysAnimate()) stop();
    };
    // Plays or pauses to match the setting and the pointer right now.
    const sync = () => {
      let on = alwaysAnimate();
      if (!on && !prefersReducedMotion()) {
        try {
          on = row.matches(":hover");
        } catch {
        }
      }
      if (on) play();
      else stop();
    };
    row.addEventListener("mouseenter", play);
    row.addEventListener("mouseleave", pause);
    const disarm = () => {
      row.removeEventListener("mouseenter", play);
      row.removeEventListener("mouseleave", pause);
      stop();
      hoverArmed.delete(row);
    };
    disarm.sync = sync;
    disarm.video = video;
    hoverArmed.set(row, disarm);
    sync();
  }
  function disarmVideoHover(row) {
    hoverArmed.get(row)?.();
  }
  function liftRowChildren(row, video) {
    let kids = liftedChildren.get(row);
    if (!kids) {
      kids = /* @__PURE__ */ new Set();
      liftedChildren.set(row, kids);
    }
    for (const child of row.children) {
      if (child === video || kids.has(child) || positioned.has(child)) continue;
      positioned.add(child);
      let position = "";
      try {
        position = window.getComputedStyle(child).position;
      } catch {
      }
      if (position !== "static") continue;
      trackStyle(child, { position: "relative" });
      kids.add(child);
    }
  }
  function paintMemberRow(row, userId, options) {
    const decorations = store.getCached(userId);
    const image = nameplateUrl(decorations);
    const video = decorations?.nameplate;
    const existing = row.querySelector(
      ":scope > [data-pd-nameplate-video]"
    );
    if (!image && !(video && isVideoValue(video))) {
      clearStyles(row);
      if (existing) {
        existing.remove();
        disarmVideoHover(row);
      }
      return;
    }
    ensurePositioned(row);
    if (!row.hasAttribute("data-pd-np")) row.setAttribute("data-pd-np", "");
    markNameplateText(row);
    if (image) {
      if (existing) {
        existing.remove();
        disarmVideoHover(row);
      }
      unliftRowChildren(row);
      trackStyle(row, {
        "background-image": `url("${cssString(image)}")`,
        "background-size": "cover",
        "background-position": "center",
        // Member and DM rows are floating pills; the account panel
        // is a flush bar and keeps its square corners.
        ...options?.rounded === false ? {} : { "border-radius": "8px" }
      });
      return;
    }
    if (video && isVideoValue(video)) {
      const url = store.videoUrl(video.mxc);
      if (!url) {
        if (existing) {
        existing.remove();
        disarmVideoHover(row);
      }
        unliftRowChildren(row);
        row.removeAttribute("data-pd-np");
        unmarkNameplateText(row);
        return;
      }
      const still = store.videoPosterUrl(video.mxc) ?? BLANK_POSTER;
      if (existing instanceof HTMLVideoElement) {
        const resrc = existing.getAttribute("src") !== url;
        if (resrc) existing.src = url;
        if (existing.getAttribute("poster") !== still) existing.poster = still;
        liftRowChildren(row, existing);
        // clearStyles() on this row (e.g. when an avatar inside it is
        // re-rendered, its anchor being the row) disarms the video, which
        // left it paused for good: re-arm it. A new source starts paused, so
        // play it again if it should be playing.
        if (hoverArmed.get(row)?.video !== existing) armVideoHover(row, existing);
        else if (resrc) hoverArmed.get(row)?.sync?.();
        return;
      }
      if (existing) {
        existing.remove();
        disarmVideoHover(row);
      }
      const node = document.createElement("video");
      node.poster = still;
      node.setAttribute("data-pd-nameplate-video", "yes");
      node.className = "zam-pd-nameplate-video";
      node.src = url;
      node.muted = true;
      node.loop = true;
      node.playsInline = true;
      node.preload = "auto";
      row.prepend(node);
      liftRowChildren(row, node);
      armVideoHover(row, node);
    }
  }
  function dmPeerOf(roomId) {
    let direct = null;
    let members = [];
    let self = null;
    try {
      direct = zam.matrix.getAccountData("m.direct");
    } catch {
      direct = null;
    }
    try {
      members = zam.matrix.getMembers(roomId);
    } catch {
      members = [];
    }
    try {
      self = selfUserId(zam);
    } catch {
      self = null;
    }
    const strangers = members.map((m) => m.userId).filter((id) => id && id !== self);
    if (strangers.length !== 1) return null;
    const peer = strangers[0];
    if (direct && typeof direct === "object") {
      const rooms = Object.values(direct).flatMap(
        (rooms2) => Array.isArray(rooms2) ? rooms2 : []
      );
      if (!rooms.includes(roomId)) return null;
    }
    return peer;
  }
  function paintDmRow(row, roomId) {
    const peer = dmPeerOf(roomId);
    if (!peer) {
      clearStyles(row);
      row.querySelector(":scope > [data-pd-nameplate-video]")?.remove();
      return;
    }
    paintMemberRow(row, peer);
  }
  function clearFooter(img) {
    try {
      const anchor = img.parentElement?.parentElement;
      anchor?.querySelector(":scope > [data-pd-avatar]")?.remove();
      if (anchor) clearStyles(anchor);
    } catch {
    }
    const panel = footerAvatars.get(img);
    if (panel) {
      clearStyles(panel);
      try {
        panel.querySelector(":scope > [data-pd-nameplate-video]")?.remove();
      } catch {
      }
    }
  }
  function paintFooter(img) {
    const panel = footerAvatars.get(img);
    const self = selfUserId(zam);
    if (!self || !panel || !panel.isConnected) {
      clearFooter(img);
      return;
    }
    paintAvatar(img, self);
    paintMemberRow(panel, self, { rounded: false });
    armPanelDims(panel);
  }
  function armPanelDims(panel) {
    let buttons = [];
    try {
      buttons = [...panel.querySelectorAll("button")];
    } catch {
      return;
    }
    for (const button of buttons) {
      if (armedDims.has(button)) continue;
      armedDims.set(button, armButtonDim(button));
    }
    for (const [button, disarm] of armedDims) {
      if (button.isConnected) continue;
      armedDims.delete(button);
      try {
        disarm();
      } catch {
      }
    }
  }
  // A CSS :hover rule (see .zam-pd-dim) rather than mouseenter/leave
  // listeners: leave events get skipped on touch taps and when a popover
  // opens over the button, which left the dim stuck on.
  function armButtonDim(button) {
    try {
      button.setAttribute("data-pd-dim", "");
    } catch {
    }
    return () => {
      try {
        button.removeAttribute("data-pd-dim");
      } catch {
      }
    };
  }
  function repaintAll() {
    if (disposed) return;
    try {
      store.syncAccount();
      store.loadOwn();
    } catch {
    }
    retryUnresolvedAvatars();
    for (const [img, userId] of avatars) {
      if (!img.isConnected) continue;
      try {
        paintAvatar(img, userId);
      } catch {
      }
    }
    for (const [row, userId] of memberRows) {
      if (!row.isConnected) continue;
      try {
        paintMemberRow(row, userId);
      } catch {
      }
    }
    for (const [row, roomId] of dmRows) {
      if (!row.isConnected) continue;
      try {
        paintDmRow(row, roomId);
      } catch {
      }
    }
    for (const img of footerAvatars.keys()) {
      if (!img.isConnected) {
        footerAvatars.delete(img);
        continue;
      }
      try {
        paintFooter(img);
      } catch {
      }
    }
    flushPlacements();
    pruneAvatarHover();
  }
  function trackAvatar(el, userId) {
    avatars.set(el, userId);
    paintAvatar(el, userId);
    if (!store.getCached(userId)) {
      void store.fetchUser(userId).then((found) => {
        if (found) schedule();
      });
    }
  }
  // The only member whose name (as Zam shows it: display name, or the
  // Matrix ID when there is none or "Show Matrix IDs" is on) is `name`.
  function memberNamed(roomId, name) {
    if (!roomId || !name) return null;
    let members = [];
    try {
      members = zam.matrix.getMembers(roomId);
    } catch {
      return null;
    }
    const byId = members.find((m) => m.userId === name);
    if (byId) return byId.userId;
    const named = members.filter((m) => (m.displayName || m.userId) === name);
    return named.length === 1 ? named[0].userId : null;
  }
  // Avatars Zam draws without a user ID in the DOM: a DM row's (its peer),
  // a voice room's call roster in the room list, and the call screen's
  // participant tiles (both looked up by the name shown beside them), and the
  // account menu's avatars (its own, and the Switch Accounts rows).
  // Returns a function that resolves the user, or null when `el` is none of
  // those. Members and m.direct may not be loaded yet, hence a function.
  function lateAvatarResolver(el, box) {
    try {
      if (el.closest('[data-zam-region="room-list"]')) {
        const button = el.closest("button");
        if (!button) return null;
        const row = button.closest("[data-room-id]");
        if (row && row.querySelector("button") === button) {
          // A room row's button is the row's own child and its avatar is
          // the room's; a DM row wraps its button (beside its call roster).
          if (button.parentElement === row) return null;
          const roomId = row.getAttribute("data-room-id");
          return () => dmPeerOf(roomId);
        }
        // Call roster entry: inside the DM row's wrapper, or (for rooms) the
        // roster block right after the room row (a drop marker may sit
        // between them).
        if (!button.hasAttribute("title")) return null;
        let roomId = row?.getAttribute("data-room-id") ?? null;
        if (!roomId) {
          let prev = button.parentElement?.previousElementSibling ?? null;
          for (let i = 0; i < 2 && prev && !prev.hasAttribute("data-room-id"); i++)
            prev = prev.previousElementSibling;
          roomId = prev?.getAttribute("data-room-id") ?? null;
        }
        const label = button.querySelector("span.truncate");
        if (!roomId || !label) return null;
        return () => memberNamed(roomId, label.textContent?.trim() ?? "");
      }
      // Account menu (a portal on document.body): your own avatar, and the
      // rows of the Switch Accounts view, whose sign-out button's title has
      // the Matrix user ID in it.
      if (el.closest(".fixed.inset-0.isolate")) {
        const anchor = box.parentElement;
        if (anchor && anchor.tagName.toLowerCase() === "div" && anchor.classList.contains("-mt-10") && anchor.classList.contains("rounded-full")) {
          return () => {
            try {
              return zam.matrix.getCurrentUserId();
            } catch {
              return null;
            }
          };
        }
        const signOut = el.closest("button")?.nextElementSibling ?? null;
        const match = signOut instanceof HTMLButtonElement ? (signOut.getAttribute("title") ?? "").match(/@[^\s:]+:[^\s]+/) : null;
        if (match) {
          const userId = match[0].replace(/[)"'.,;]+$/, "");
          return () => userId;
        }
        return null;
      }
      // Call screen tiles: the compact strip's tile carries the name as its
      // title; the big grid's has it in a label under the avatar instead.
      const tile = box.parentElement;
      if (tile && tile.closest('[data-zam-region="call"]')) {
        const tileName = () => {
          const title = tile.getAttribute("title");
          if (title) return title;
          const label = tile.querySelector(":scope > div > span.truncate");
          if (label?.textContent?.trim()) return label.textContent.trim();
          return el instanceof HTMLImageElement ? el.alt : "";
        };
        return () => {
          let roomId = null;
          try {
            roomId = zam.navigation.getActiveRoomId();
          } catch {
          }
          return memberNamed(roomId, tileName());
        };
      }
    } catch {
    }
    return null;
  }
  // Retries the avatars whose user couldn't be told yet (members not loaded).
  function retryUnresolvedAvatars() {
    for (const [el, resolve] of unresolvedAvatars) {
      if (!el.isConnected) {
        unresolvedAvatars.delete(el);
        continue;
      }
      let userId = null;
      try {
        userId = resolve();
      } catch {
      }
      if (!userId) continue;
      unresolvedAvatars.delete(el);
      try {
        trackAvatar(el, userId);
      } catch {
      }
    }
  }
  disposables.push(
    zam.dom.observe(AVATAR_SELECTOR, {
      added(el) {
        if (!(el instanceof HTMLElement) || isOwnOverlay(el))
          return;
        const box = avatarBoxOf(el);
        if (!box) return;
        try {
          if (el.closest('[data-zam-region="space-sidebar"]')) return;
        } catch {
        }
        if (isTimelineAvatar(el) && !isRowAuthorAvatar(el, box)) return;
        if (isFooterAvatar(el, box)) {
          const panel = footerPanelOf(box);
          if (!panel) return;
          footerAvatars.set(el, panel);
          paintFooter(el);
          return () => {
            footerAvatars.delete(el);
            clearFooter(el);
          };
        }
        let userId = rowUserId(el);
        if (!userId) {
          const resolve = lateAvatarResolver(el, box);
          if (!resolve) return;
          userId = resolve();
          if (!userId) unresolvedAvatars.set(el, resolve);
        }
        if (userId) trackAvatar(el, userId);
        return () => {
          unresolvedAvatars.delete(el);
          avatars.delete(el);
          try {
            const anchor = el.parentElement?.parentElement;
            anchor?.querySelector(":scope > [data-pd-avatar]")?.remove();
            if (anchor) clearStyles(anchor);
            // The anchor can be a nameplate row itself: that just stripped
            // its nameplate and paused its video, so paint it back.
            if (anchor && (memberRows.has(anchor) || dmRows.has(anchor) || [...footerAvatars.values()].includes(anchor))) schedule();
          } catch {
          }
        };
      }
    }),
    zam.dom.observe(MEMBER_ROW_SELECTOR, {
      added(el) {
        const userId = el.getAttribute("data-user-id");
        if (!userId) return;
        memberRows.set(el, userId);
        paintMemberRow(el, userId);
        if (!store.getCached(userId)) {
          void store.fetchUser(userId).then((found) => {
            if (found) schedule();
          });
        }
        return () => {
          memberRows.delete(el);
          clearStyles(el);
          try {
            el.querySelector(
              ":scope > [data-pd-nameplate-video]"
            )?.remove();
          } catch {
          }
        };
      }
    }),
    zam.dom.observe(DM_ROW_SELECTOR, {
      added(el) {
        const roomId = el.getAttribute("data-room-id");
        if (!roomId) return;
        dmRows.set(el, roomId);
        paintDmRow(el, roomId);
        return () => {
          dmRows.delete(el);
          clearStyles(el);
          try {
            el.querySelector(
              ":scope > [data-pd-nameplate-video]"
            )?.remove();
          } catch {
          }
        };
      }
    })
  );
  const stopStore = store.onChange(schedule);
  // Toggling "Always animate" re-syncs the videos and repaints the avatars;
  // a tab coming back into view starts always-on videos (play() skips hidden).
  const syncVideos = () => {
    for (const disarm of hoverArmed.values()) {
      try {
        disarm.sync?.();
      } catch {
      }
    }
  };
  try {
    const settingsSub = zam.settings?.onChange?.(() => {
      syncVideos();
      schedule();
    });
    if (settingsSub) disposables.push(settingsSub);
  } catch {
  }
  try {
    const onVisible = () => {
      if (!document.hidden && alwaysAnimate()) syncVideos();
    };
    document.addEventListener("visibilitychange", onVisible);
    disposables.push({
      dispose() {
        document.removeEventListener("visibilitychange", onVisible);
      }
    });
  } catch {
  }
  disposables.push({
    dispose() {
      try {
        stopStore();
      } catch {
      }
    }
  });
  disposables.push(
    // A sync used to repaint every tracked row and avatar, several times a
    // second on a busy account. The store notifies (and so schedules a
    // repaint) when something the overlays draw actually changed.
    zam.events.on("sync", () => {
      store.syncAccount();
      store.loadOwn();
      if (unresolvedAvatars.size) retryUnresolvedAvatars();
    }),
    zam.events.on("room-enter", schedule)
  );
  // On mobile Zam's "sync" event can fire before the account data carrying
  // our own set has landed (or not again for a long while), which left our
  // own flair blank until something else repainted. Also reload it on the
  // SDK's account data event, when the app returns to the foreground, and
  // on a short poll until it shows up.
  const reloadOwn = () => {
    if (disposed) return;
    try {
      store.syncAccount();
      store.loadOwn();
    } catch {
    }
  };
  try {
    const client = unsafeClientOf(zam);
    if (client && typeof client.on === "function") {
      const onAccountData = (event) => {
        try {
          if (event?.getType?.() !== ACCOUNT_DATA_KEY) return;
        } catch {
          return;
        }
        reloadOwn();
      };
      client.on("accountData", onAccountData);
      disposables.push({
        dispose() {
          try {
            client.removeListener?.("accountData", onAccountData);
          } catch {
          }
        }
      });
    }
  } catch {
  }
  try {
    const onVisible = () => {
      if (!document.hidden) reloadOwn();
    };
    document.addEventListener("visibilitychange", onVisible);
    disposables.push({
      dispose() {
        document.removeEventListener("visibilitychange", onVisible);
      }
    });
  } catch {
  }
  {
    const started = Date.now();
    const poll = window.setInterval(() => {
      reloadOwn();
      const loaded = Object.keys(store.getOwn()).length > 0;
      if (loaded || Date.now() - started > OWN_POLL_MS) window.clearInterval(poll);
    }, 3e3);
    disposables.push({
      dispose() {
        window.clearInterval(poll);
      }
    });
  }
  try {
    const onResize = () => schedule();
    window.addEventListener("resize", onResize);
    disposables.push({
      dispose() {
        window.removeEventListener("resize", onResize);
      }
    });
  } catch {
  }
  schedule();
  return () => {
    disposed = true;
    if (frame !== null) {
      window.cancelAnimationFrame(frame);
      frame = null;
    }
    if (placeFrame !== null) {
      window.cancelAnimationFrame(placeFrame);
      placeFrame = null;
    }
    placements.clear();
    try {
      resizeObserver?.disconnect();
    } catch {
    }
    resizeObserver = null;
    pruneAvatarHover(true);
    for (const disposable of disposables) {
      try {
        disposable.dispose();
      } catch {
      }
    }
    disposables.length = 0;
    document.querySelectorAll("[data-pd-avatar],[data-pd-nameplate-video]").forEach((node) => {
      try {
        node.remove();
      } catch {
      }
    });
    for (const el of inlineStyles.keys()) clearStyles(el);
    liftedChildren.clear();
    for (const disarm of armedDims.values()) {
      try {
        disarm();
      } catch {
      }
    }
    armedDims.clear();
    avatars.clear();
    memberRows.clear();
    dmRows.clear();
    footerAvatars.clear();
  };
}

// src/profile-decorations/profileSection.ts
function h2(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== void 0) el.textContent = text;
  return el;
}
function findCardRoot(section) {
  let node = section.parentElement;
  for (let depth = 0; depth < 8 && node; depth += 1) {
    try {
      const position = window.getComputedStyle(node).position;
      if (position === "fixed" || position === "absolute") return node;
    } catch {
      return null;
    }
    if (node === document.body) return null;
    node = node.parentElement;
  }
  return null;
}
function needsPositioning(root) {
  try {
    return window.getComputedStyle(root).position === "static";
  } catch {
    return false;
  }
}
function installProfileSection(zam, store) {
  const section = zam.members.addProfileSection({
    id: "profile-decorations",
    render(el, ctx) {
      const cleanups = [];
      const onDispose = [];
      let alive = true;
      let open = false;
      const wrap = h2("div", "zam-pd-dropdown");
      const header = document.createElement("button");
      header.type = "button";
      header.className = "zam-pd-dropbtn";
      header.setAttribute("aria-expanded", "false");
      const chevron = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "svg"
      );
      chevron.setAttribute("viewBox", "0 0 20 20");
      chevron.setAttribute("fill", "currentColor");
      chevron.setAttribute("aria-hidden", "true");
      chevron.setAttribute("class", "zam-pd-chev");
      const chevronPath = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "path"
      );
      chevronPath.setAttribute(
        "d",
        "M7.21 14.77a.75.75 0 0 1 .02-1.06L11.17 10 7.23 6.29a.75.75 0 1 1 1.04-1.08l4.5 4.25a.75.75 0 0 1 0 1.08l-4.5 4.25a.75.75 0 0 1-1.06-.02Z"
      );
      chevron.appendChild(chevronPath);
      const label = h2("span", "zam-pd-droplabel", "Profile decorations");
      const count = h2("span", "zam-pd-dropcount", "");
      header.append(chevron, label, count);
      const body = h2("div", "zam-pd-dropbody");
      body.hidden = true;
      const note = h2("p", "zam-pd-note", "");
      const thumbs = h2("div", "zam-pd-thumbs");
      body.append(note, thumbs);
      wrap.append(header, body);
      el.appendChild(wrap);
      onDispose.push(() => {
        try {
          wrap.remove();
        } catch {
        }
      });
      header.addEventListener("click", () => {
        open = !open;
        body.hidden = !open;
        header.setAttribute("aria-expanded", String(open));
      });
      const paint = () => {
        if (!alive) return;
        try {
          store.syncAccount();
        } catch {
        }
        let decorations = store.getCached(ctx.userId);
        paintPreview2(
          thumbs,
          note,
          count,
          ctx.userId,
          decorations,
          store
        );
        dressCard(zam, store, wrap, ctx.userId, decorations, cleanups);
        if (!decorations) {
          void store.fetchUser(ctx.userId).then((found) => {
            if (found && alive) {
              const next = store.getCached(ctx.userId);
              paintPreview2(
                thumbs,
                note,
                count,
                ctx.userId,
                next,
                store
              );
              dressCard(
                zam,
                store,
                wrap,
                ctx.userId,
                next,
                cleanups
              );
            }
          });
        }
      };
      const stopListening = store.onChange(paint);
      onDispose.push(() => {
        try {
          stopListening();
        } catch {
        }
      });
      let resizeFrame = null;
      const onResize = () => {
        if (!alive || resizeFrame !== null) return;
        resizeFrame = window.requestAnimationFrame(() => {
          resizeFrame = null;
          if (alive) paint();
        });
      };
      window.addEventListener("resize", onResize);
      onDispose.push(() => {
        window.removeEventListener("resize", onResize);
        if (resizeFrame !== null) {
          window.cancelAnimationFrame(resizeFrame);
          resizeFrame = null;
        }
      });
      const healthTimer = window.setInterval(() => {
        if (!alive) return;
        let decorations = null;
        let root = null;
        try {
          decorations = store.getCached(ctx.userId);
          root = findCardRoot(wrap);
        } catch {
          return;
        }
        if (!root) return;
        let rootWidth = 0;
        try {
          // The padding box, the same box the frames are positioned in.
          rootWidth = root.clientWidth;
        } catch {
          rootWidth = 0;
        }
        const sheet = isSheetLayout();
        const checks = [];
        if (decorations?.avatarDecoration) {
          checks.push({
            selector: "[data-pd-avatar]",
            geometry: false
          });
        }
        if (decorations?.profileEffect && !isVideoValue(decorations.profileEffect)) {
          checks.push({
            selector: "[data-pd-effect]",
            geometry: false
          });
        }
        if (decorations?.frameTop) {
          checks.push({
            selector: '[data-pd-frame="top"]',
            geometry: true,
            // In the sheet the top frame is the sheet's sibling, not its child.
            outside: sheet
          });
        }
        if (!sheet && decorations?.frameBottom) {
          checks.push({
            selector: '[data-pd-frame="bottom"]',
            geometry: true
          });
        }
        let missing = false;
        const reloadable = [];
        for (const check of checks) {
          let node = null;
          try {
            node = check.outside ? root.parentElement?.querySelector(`:scope > ${check.selector}`) ?? null : root.querySelector(check.selector);
          } catch {
            continue;
          }
          if (!(node instanceof HTMLImageElement)) {
            missing = true;
            continue;
          }
          reloadable.push(node);
          if (!check.geometry || rootWidth <= 0) continue;
          const edge = node.getAttribute("data-pd-frame") === "top" ? node.style.top : node.style.bottom;
          if (!edge) missing = true;
        }
        for (const img of reloadable) {
          let broken = false;
          try {
            broken = img.complete && img.naturalWidth === 0;
          } catch {
            broken = false;
          }
          if (!broken) continue;
          let attempts = 0;
          let base;
          try {
            attempts = Number.parseInt(
              img.dataset.pdRetries ?? "0",
              10
            );
            if (!Number.isFinite(attempts)) attempts = 0;
            base = img.dataset.pdSrc ?? void 0;
          } catch {
            attempts = 0;
            base = void 0;
          }
          // A host blob: URL cannot be retried by query string. It was
          // revoked (evicted host-side), so repaint: imageUrl() asks again.
          if (base && base.startsWith("blob:")) {
            missing = true;
            continue;
          }
          if (!base || attempts >= 2) continue;
          try {
            img.dataset.pdRetries = String(attempts + 1);
            img.src = `${base}${base.includes("?") ? "&" : "?"}pdretry=${attempts + 1}`;
          } catch {
          }
        }
        if (missing) {
          // Force a rebuild: the kept nodes are what is broken.
          cleanups.dressing = null;
          paint();
        }
      }, 2e3);
      onDispose.push(() => {
        window.clearInterval(healthTimer);
      });
      paint();
      // Opening a profile card always shows current flair; onChange repaints.
      void store.fetchUser(ctx.userId, { force: true });
      return () => {
        alive = false;
        for (const stop of onDispose.splice(0)) {
          try {
            stop();
          } catch {
          }
        }
        for (const cleanup of cleanups.splice(0)) {
          try {
            cleanup();
          } catch {
          }
        }
      };
    }
  });
  return () => {
    try {
      section.dispose();
    } catch {
    }
  };
}
function paintPreview2(thumbs, note, count, userId, decorations, store) {
  thumbs.textContent = "";
  const slots = Object.entries(decorations ?? {}).filter((entry) => entry[1]);
  count.textContent = slots.length > 0 ? `(${slots.length})` : "";
  if (slots.length === 0) {
    note.textContent = ctxNote(userId, false);
    const empty = document.createElement("span");
    empty.className = "zam-pd-hint";
    empty.textContent = "No decorations yet.";
    thumbs.appendChild(empty);
    return;
  }
  // Someone else's card: each decoration can be copied into your own set
  // (the same mxc:// media, so nothing is re-uploaded).
  const self = selfUserId(store.zam);
  const canTake = !!self && userId !== self;
  note.textContent = canTake ? "Equipped flair, rendered by this plugin. Use copies one into your own decorations." : ctxNote(userId, true);
  for (const [slot, value] of slots) {
    const cell = document.createElement("div");
    cell.className = "zam-pd-preview";
    cell.title = slotLabel(slot) ?? slot;
    const width = slot === "avatarDecoration" || slot === "profileEffect" ? 0 : 96;
    const url = store.previewUrl(value, width);
    if (!url) continue;
    if (isVideoValue(value)) {
      cell.appendChild(authedVideo(store, value.mxc, url));
    } else {
      const img = document.createElement("img");
      img.src = url;
      img.alt = "";
      img.draggable = false;
      cell.appendChild(img);
    }
    thumbs.appendChild(decorationItem(cell, slot, value, store, canTake));
  }
}
var MIME_EXTENSIONS = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/jxl": "jxl",
  "image/svg+xml": "svg",
  "video/webm": "webm"
};
/** A file name for a downloaded decoration: its name, with an extension. */
function decorationFileName(value, slot) {
  let name = (value.name || slot).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").trim() || slot;
  const ext = MIME_EXTENSIONS[value.mime];
  if (ext && !name.toLowerCase().endsWith(`.${ext}`) && !(ext === "jpg" && /\.jpeg$/i.test(name))) name += `.${ext}`;
  return name;
}
/** The download button: fetches the original file and saves it. */
function downloadButton(slot, value, store) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "zam-pd-dlbtn";
  const idle = () => {
    button.disabled = false;
    button.textContent = "\u2193";
  };
  idle();
  button.title = `Download this ${(slotLabel(slot) ?? slot).toLowerCase()}`;
  button.setAttribute("aria-label", button.title);
  button.addEventListener("click", () => {
    if (button.disabled) return;
    button.disabled = true;
    button.textContent = "\u2026";
    store.fetchOriginal(value.mxc).then(
      (blob) => {
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = decorationFileName(value, slot);
        link.style.display = "none";
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 6e4);
        if (button.isConnected) idle();
      },
      (error) => {
        console.warn("[profile-decorations] could not download decoration", error);
        if (!button.isConnected) return;
        button.textContent = "!";
        window.setTimeout(() => {
          if (button.isConnected) idle();
        }, 2500);
      }
    );
  });
  return button;
}
/**
 * A decoration thumb on a profile card with its buttons: Download always,
 * and on someone else's card Use, which copies it into your own slot.
 * Replacing something you already have asks first (a second click); copying
 * what you already wear just says so.
 */
function decorationItem(cell, slot, value, store, canTake) {
  const item = document.createElement("div");
  item.className = "zam-pd-take";
  item.append(cell, downloadButton(slot, value, store));
  if (!canTake) return item;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "zam-pd-takebtn";
  const label = slotLabel(slot) ?? slot;
  const mine = () => store.getOwn()[slot];
  const idle = () => {
    const current = mine();
    button.disabled = current?.mxc === value.mxc;
    button.textContent = button.disabled ? "Equipped" : "Use";
    button.title = button.disabled ? `Already your ${label.toLowerCase()}` : current ? `Replace your ${label.toLowerCase()} with this one` : `Use as your ${label.toLowerCase()}`;
    delete button.dataset.confirm;
  };
  idle();
  let resetTimer = null;
  button.addEventListener("click", () => {
    if (button.disabled) return;
    const current = mine();
    if (current && button.dataset.confirm !== "yes") {
      button.dataset.confirm = "yes";
      button.textContent = "Replace?";
      window.clearTimeout(resetTimer);
      resetTimer = window.setTimeout(() => {
        if (button.isConnected && button.dataset.confirm === "yes") idle();
      }, 4e3);
      return;
    }
    window.clearTimeout(resetTimer);
    button.disabled = true;
    button.textContent = "Saving\u2026";
    store.saveSlot(slot, value).then(
      () => {
        if (button.isConnected) idle();
      },
      (error) => {
        console.warn("[profile-decorations] could not copy decoration", error);
        if (!button.isConnected) return;
        button.disabled = false;
        button.textContent = "Failed";
        resetTimer = window.setTimeout(() => {
          if (button.isConnected) idle();
        }, 2500);
      }
    );
  });
  item.appendChild(button);
  return item;
}
function ctxNote(userId, has) {
  void userId;
  return has ? "Equipped flair, rendered by this plugin." : "Nothing equipped. Upload flair in Settings \u2192 Account \u2192 Profile decorations.";
}
function clearDressing(cleanups) {
  cleanups.dressing = null;
  for (const cleanup of cleanups.splice(0)) {
    try {
      cleanup();
    } catch {
    }
  }
}
function findCardAvatar(root) {
  let found = null;
  try {
    for (const img of root.querySelectorAll(`img, ${AVATAR_GLYPH}`)) {
      if (!(img instanceof HTMLElement)) continue;
      if (img.closest("[data-pd-avatar],[data-pd-effect],[data-pd-frame]")) {
        continue;
      }
      if (avatarBoxOf(img)) {
        found = img;
        break;
      }
    }
  } catch {
    return null;
  }
  return found;
}
function isSheetLayout() {
  try {
    return window.matchMedia("(hover: none)").matches || window.matchMedia("(pointer: coarse)").matches;
  } catch {
    return false;
  }
}
function prefersReducedMotion() {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}
/**
 * Whether list decorations play all the time ("Always animate"). The only
 * reader of that setting. It is an explicit opt-in, so it wins over the
 * system's reduce-motion preference (which otherwise keeps everything still,
 * hover included).
 */
function alwaysAnimateOn(zam) {
  try {
    return zam.settings?.get?.(ALWAYS_ANIMATE_KEY, false) === true;
  } catch {
    return false;
  }
}
var FRAME_DESIGN_INNER_WIDTH = 1200;
var FRAME_OVERFLOW_TOP = 280;
// Design units below the card's bottom edge (202 drew the bottom frame about 15 px low on Zam's 288 px card).
var FRAME_OVERFLOW_BOTTOM = 139;
var FRAME_OVERFLOW_X = 56;
/** The card's top and bottom border widths: the padding box sits inside them. */
function frameBorderWidths(root) {
  try {
    const style = window.getComputedStyle(root);
    return {
      top: Number.parseFloat(style.borderTopWidth) || 0,
      bottom: Number.parseFloat(style.borderBottomWidth) || 0
    };
  } catch {
    return { top: 0, bottom: 0 };
  }
}
/**
 * What a dressing would draw right now: the card root and each overlay's URL.
 * Two equal signatures draw the same nodes, so a repaint can keep them.
 */
function dressingSignature(store, root, decorations, sheet) {
  const urlOf = (value) => value && !isVideoValue(value) ? store.imageUrl(value.mxc, value.mime) : null;
  return JSON.stringify([
    sheet,
    urlOf(decorations.avatarDecoration),
    decorations.avatarDecoration ? decorationScale(decorations.avatarDecoration) : null,
    urlOf(decorations.profileEffect),
    urlOf(decorations.frameTop),
    sheet ? null : urlOf(decorations.frameBottom)
  ]);
}
/**
 * `cardRoot`, when given, is the card itself (the inline Settings preview,
 * which is neither positioned nor ever the mobile sheet); otherwise the card
 * is found from `section`, an element inside it.
 */
function dressCard(zam, store, section, userId, decorations, cleanups, cardRoot = null) {
  const sheet = cardRoot ? false : isSheetLayout();
  // The mobile bottom sheet is pinned to the screen's bottom edge, so it has no
  // room for a bottom frame; the top frame is drawn above it (see below).
  const frameTop = decorations?.frameTop;
  const frameBottom = !sheet ? decorations?.frameBottom : void 0;
  const hasDressing = decorations && (decorations.avatarDecoration ?? decorations.profileEffect ?? frameTop ?? frameBottom);
  const root = hasDressing ? cardRoot ?? findCardRoot(section) : null;
  // The store notifies on every fetched user and every resolved image, so a
  // card repaints often while a room loads. Rebuilding the overlays each time
  // restarted (and on phones re-decoded) a large animated effect, which could
  // keep it blank; keep the drawn nodes when they would come out the same.
  const signature = root ? dressingSignature(store, root, decorations, sheet) : null;
  const kept = cleanups.dressing;
  if (signature && kept && kept.signature === signature && kept.root === root && kept.nodes.every((node) => node.isConnected)) {
    return;
  }
  clearDressing(cleanups);
  cleanups.dressing = null;
  if (!decorations || !hasDressing || !root) return;
  const disposables = [];
  const nodes = [];
  let complete = true;
  const remove = (node) => {
    try {
      node.remove();
    } catch {
    }
  };
  if (needsPositioning(root)) {
    try {
      disposables.push(zam.dom.style(root, { position: "relative" }));
    } catch {
    }
  }
  const overflow = (() => {
    try {
      return window.getComputedStyle(root).overflow;
    } catch {
      return "";
    }
  })();
  // The sheet scrolls, so it keeps its overflow: its top frame lives outside it.
  if (frameBottom || frameTop && !sheet) {
    if (overflow !== "visible") {
      try {
        disposables.push(zam.dom.style(root, { overflow: "visible" }));
      } catch {
      }
    }
  }
  if (decorations.avatarDecoration) {
    const img = findCardAvatar(root);
    const box = img && avatarBoxOf(img);
    const anchor = box?.parentElement ?? null;
    const url = store.imageUrl(decorations.avatarDecoration.mxc, decorations.avatarDecoration.mime);
    if (img && box && anchor && url) {
      try {
        if (window.getComputedStyle(anchor).position === "static") {
          disposables.push(
            zam.dom.style(anchor, { position: "relative" })
          );
        }
      } catch {
      }
      const overlay = document.createElement("img");
      overlay.setAttribute("data-pd-avatar", "yes");
      overlay.className = "zam-pd-avatar";
      overlay.src = url;
      try {
        overlay.dataset.pdSrc = url;
      } catch {
      }
      overlay.alt = "";
      overlay.draggable = false;
      box.after(overlay);
      try {
        placeAvatarOverlay(overlay, box, anchor, decorationScale(decorations.avatarDecoration));
      } catch {
      }
      nodes.push(overlay);
      cleanups.push(() => remove(overlay));
    } else {
      // Not drawn yet (no URL or no avatar): the next repaint must retry.
      complete = false;
    }
  }
  if (decorations.profileEffect && !isVideoValue(decorations.profileEffect)) {
    const url = store.imageUrl(decorations.profileEffect.mxc, decorations.profileEffect.mime);
    if (url) {
      const effect = document.createElement("img");
      effect.setAttribute("data-pd-effect", "yes");
      effect.className = "zam-pd-effect";
      effect.src = url;
      try {
        effect.dataset.pdSrc = url;
      } catch {
      }
      effect.alt = "";
      effect.draggable = false;
      root.appendChild(effect);
      nodes.push(effect);
      cleanups.push(() => remove(effect));
    }
  }
  // Frames are absolutely positioned against the card's padding box (inside
  // its border), so the design scale and the width use that box too. The
  // overhang is measured from the card's outer edge, so the border's width is
  // added to the offset on the side that has one.
  const frames = [];
  const layoutFrames = () => {
    const width = root.clientWidth;
    if (width <= 0) return;
    const scale = width / FRAME_DESIGN_INNER_WIDTH;
    const borders = frameBorderWidths(root);
    for (const { img, kind } of frames) {
      try {
        img.style.width = `${width + 2 * FRAME_OVERFLOW_X * scale}px`;
        if (kind === "top") {
          img.style.top = `${-FRAME_OVERFLOW_TOP * scale - borders.top}px`;
          img.style.bottom = "auto";
        } else {
          img.style.bottom = `${-FRAME_OVERFLOW_BOTTOM * scale - borders.bottom}px`;
          img.style.top = "auto";
        }
      } catch {
      }
    }
  };
  const frame = (kind, value) => {
    if (isVideoValue(value)) return;
    const url = store.imageUrl(value.mxc, value.mime);
    if (!url) return;
    const img = document.createElement("img");
    img.setAttribute("data-pd-frame", kind);
    img.className = `zam-pd-frame zam-pd-frame--${kind}`;
    img.alt = "";
    img.draggable = false;
    img.src = url;
    try {
      img.dataset.pdSrc = url;
    } catch {
    }
    frames.push({ img, kind });
    nodes.push(img);
    root.appendChild(img);
    cleanups.push(() => remove(img));
    layoutFrames();
  };
  if (frameTop && sheet) sheetFrame(store, root, frameTop, nodes, cleanups);
  else if (frameTop) frame("top", frameTop);
  if (frameBottom) frame("bottom", frameBottom);
  if (frames.length && typeof ResizeObserver !== "undefined") {
    // Re-lay out when the card resizes (or first gets a width).
    const observer = new ResizeObserver(() => layoutFrames());
    observer.observe(root);
    cleanups.push(() => observer.disconnect());
  }
  cleanups.push(() => {
    for (const disposable of disposables.splice(0)) {
      try {
        disposable.dispose();
      } catch {
      }
    }
  });
  cleanups.dressing = complete ? { signature, root, nodes } : null;
}

/**
 * The top frame on the mobile bottom sheet. The sheet is a fixed scroll
 * container (max-height 70vh, overflow-y auto), so a child hanging above its
 * edge would be clipped; the frame is instead a fixed sibling right after the
 * sheet, kept over its top edge on the same design grid as the card. The
 * sheet flies in, is dragged by swipes, and springs back, so its edge is
 * tracked each animation frame while it moves and the loop idles once it
 * has been still for a second.
 */
function sheetFrame(store, root, value, nodes, cleanups) {
  if (isVideoValue(value)) return;
  const url = store.imageUrl(value.mxc, value.mime);
  const parent = root.parentElement;
  if (!url || !parent) return;
  const img = document.createElement("img");
  img.setAttribute("data-pd-frame", "top");
  img.className = "zam-pd-frame zam-pd-frame--top zam-pd-frame--sheet";
  img.alt = "";
  img.draggable = false;
  img.src = url;
  try {
    img.dataset.pdSrc = url;
  } catch {
  }
  root.after(img);
  nodes.push(img);
  let last = "";
  const place = () => {
    const width = root.clientWidth;
    if (width <= 0) return false;
    const rect = root.getBoundingClientRect();
    const scale = width / FRAME_DESIGN_INNER_WIDTH;
    const top = rect.top - FRAME_OVERFLOW_TOP * scale;
    const left = rect.left + rect.width / 2;
    const key = `${width}|${top}|${left}`;
    if (key === last) return false;
    last = key;
    img.style.width = `${width + 2 * FRAME_OVERFLOW_X * scale}px`;
    img.style.top = `${top}px`;
    img.style.left = `${left}px`;
    img.style.bottom = "auto";
    return true;
  };
  let raf = null;
  let still = 0;
  const tick = () => {
    raf = null;
    if (!img.isConnected || !root.isConnected) return;
    try {
      still = place() ? 0 : still + 1;
    } catch {
      return;
    }
    if (still < 60) raf = window.requestAnimationFrame(tick);
  };
  const wake = () => {
    still = 0;
    if (raf === null) raf = window.requestAnimationFrame(tick);
  };
  try {
    place();
  } catch {
  }
  wake();
  const events = ["pointerdown", "pointermove", "pointerup", "touchstart", "touchmove", "touchend", "animationstart", "transitionrun", "resize"];
  const opts = { capture: true, passive: true };
  for (const type of events) window.addEventListener(type, wake, opts);
  let observer = null;
  if (typeof ResizeObserver !== "undefined") {
    observer = new ResizeObserver(wake);
    observer.observe(root);
  }
  cleanups.push(() => {
    for (const type of events) window.removeEventListener(type, wake, opts);
    observer?.disconnect();
    if (raf !== null) window.cancelAnimationFrame(raf);
    raf = null;
    try {
      img.remove();
    } catch {
    }
  });
}

// src/profile-decorations/styles.ts
var PROFILE_DECORATIONS_CSS = `
.zam-pd-section {
    margin: 0;
    padding: 12px;
    border: 1px solid var(--zam-divider, #3f4147);
    border-radius: 8px;
    background: var(--zam-bg-secondary, #2b2d31);
    color: var(--zam-text-primary, #f2f3f5);
    font-size: 12px;
    line-height: 1.4;
}
.zam-pd-title {
    margin: 0 0 2px;
    font-size: 12px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--zam-text-muted, #949ba4);
}
.zam-pd-note {
    margin: 0 0 10px;
    color: var(--zam-text-muted, #949ba4);
    font-size: 11px;
}
/* Profile-card dropdown, mirroring the sessions field: a header button
   with a chevron and a count, with the previews hidden until expanded so
   the section can never overflow the card. */
.zam-pd-dropdown {
    margin: 0;
}
.zam-pd-dropbtn {
    display: flex;
    align-items: center;
    gap: 4px;
    width: 100%;
    min-width: 0;
    padding: 0;
    border: 0;
    background: none;
    color: var(--zam-text-muted, #949ba4);
    font-size: 12px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    text-align: start;
    cursor: pointer;
}
.zam-pd-dropbtn:hover {
    color: var(--zam-text-primary, #f2f3f5);
}
.zam-pd-chev {
    flex: 0 0 auto;
    width: 12px;
    height: 12px;
    transition: transform 0.15s ease;
}
.zam-pd-dropbtn[aria-expanded="true"] .zam-pd-chev {
    transform: rotate(90deg);
}
.zam-pd-droplabel {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.zam-pd-dropcount {
    flex: 0 0 auto;
    font-weight: 600;
}
.zam-pd-dropbody {
    margin-top: 8px;
    min-width: 0;
}
.zam-pd-dropbody[hidden] {
    display: none;
}
.zam-pd-thumbs {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    min-width: 0;
}
.zam-pd-take {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 4px;
    width: 64px;
}
.zam-pd-take > .zam-pd-preview {
    width: 64px;
    height: 48px;
}
.zam-pd-takebtn {
    font: inherit;
    font-size: 11px;
    line-height: 1;
    padding: 4px 0;
    border: 0;
    border-radius: 4px;
    cursor: pointer;
    color: #fff;
    background: var(--zam-accent, #5865f2);
}
/* Download: a small badge on the thumb's top-end corner. */
.zam-pd-dlbtn {
    position: absolute;
    top: 3px;
    inset-inline-end: 3px;
    width: 18px;
    height: 18px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    font: inherit;
    font-size: 11px;
    line-height: 18px;
    text-align: center;
    cursor: pointer;
    color: #fff;
    background: rgba(0, 0, 0, 0.6);
}
.zam-pd-dlbtn:hover:not(:disabled) {
    background: var(--zam-accent, #5865f2);
}
.zam-pd-dlbtn:disabled {
    cursor: default;
}
.zam-pd-takebtn:hover:not(:disabled) {
    filter: brightness(1.1);
}
.zam-pd-takebtn[data-confirm="yes"] {
    background: var(--zam-danger, #da373c);
}
.zam-pd-takebtn:disabled {
    cursor: default;
    color: var(--zam-text-muted, #949ba4);
    background: var(--zam-bg-tertiary, #1e1f22);
}
.zam-pd-row {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 0;
    border-top: 1px solid var(--zam-divider, #3f4147);
}
.zam-pd-row:first-of-type {
    border-top: 0;
}
.zam-pd-preview {
    position: relative;
    flex: 0 0 auto;
    width: 48px;
    height: 48px;
    overflow: hidden;
    border-radius: 8px;
    background: var(--zam-bg-tertiary, #1e1f22);
}
.zam-pd-preview img,
.zam-pd-preview video {
    width: 100%;
    height: 100%;
    object-fit: contain;
}
.zam-pd-preview--empty {
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--zam-text-muted, #949ba4);
    font-size: 16px;
}
.zam-pd-meta {
    flex: 1 1 auto;
    min-width: 0;
}
.zam-pd-name {
    color: var(--zam-text-primary, #f2f3f5);
    font-size: 13px;
    font-weight: 600;
}
.zam-pd-hint {
    margin: 2px 0 0;
    color: var(--zam-text-muted, #949ba4);
    font-size: 11px;
}
.zam-pd-file {
    display: block;
    margin-top: 4px;
    max-width: 100%;
    color: var(--zam-text-muted, #949ba4);
    font-size: 11px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.zam-pd-status {
    margin: 4px 0 0;
    font-size: 11px;
}
.zam-pd-status--busy {
    color: var(--zam-text-muted, #949ba4);
}
.zam-pd-status--error {
    color: rgb(var(--zam-danger-rgb, 240, 71, 71));
}
.zam-pd-status--ok {
    color: #23a55a;
}
.zam-pd-actions {
    display: flex;
    flex: 0 0 auto;
    gap: 6px;
}
.zam-pd-btn {
    padding: 6px 10px;
    border: 0;
    border-radius: 6px;
    background: var(--zam-bg-tertiary, #1e1f22);
    color: var(--zam-text-primary, #f2f3f5);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
}
.zam-pd-btn:hover:not(:disabled) {
    background: var(--zam-bg-hover, #35373c);
}
.zam-pd-btn:disabled {
    opacity: 0.5;
    cursor: default;
}
.zam-pd-btn--primary {
    background: var(--zam-accent, #5865f2);
    color: #fff;
}
.zam-pd-btn--primary:hover:not(:disabled) {
    background: var(--zam-accent-hover, #4752c4);
}
.zam-pd-stock {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin-top: 6px;
}
.zam-pd-stock-label {
    width: 100%;
    color: var(--zam-text-muted, #949ba4);
    font-size: 11px;
}
.zam-pd-stock-btn {
    width: 40px;
    height: 40px;
    padding: 2px;
    border: 1px solid var(--zam-divider, #3f4147);
    border-radius: 8px;
    background: var(--zam-bg-tertiary, #1e1f22);
    cursor: pointer;
}
.zam-pd-stock-btn:hover:not(:disabled) {
    border-color: var(--zam-accent, #5865f2);
}
.zam-pd-stock-btn:disabled {
    opacity: 0.5;
    cursor: default;
}
.zam-pd-stock-picker[hidden] {
    display: none;
}
.zam-pd-stock-text {
    display: block;
    overflow: hidden;
    color: var(--zam-text-muted, #949ba4);
    font-size: 9px;
    line-height: 1.1;
    word-break: break-word;
}
.zam-pd-stock-error {
    margin: 6px 0 0;
    color: var(--zam-text-muted, #949ba4);
    font-size: 11px;
}
.zam-pd-stores-refresh {
    margin-top: 12px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--zam-text-link, #00a8fc);
    font-size: 12px;
    cursor: pointer;
}
.zam-pd-stores-refresh:hover {
    text-decoration: underline;
}
.zam-pd-stock-btn img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
}
/* Own nodes layered over Zam's avatars and rows. Geometry for the avatar
   decoration is measured inline (see placeAvatarOverlay): it sits on the
   avatar box's parent, outside the box's overflow-hidden squircle, so the
   art overhangs the avatar instead of being cropped to it. max-width/height
   are unset because Tailwind's preflight clamps images to 100% of their
   container, which would shrink the overhang back to the avatar footprint
   while the measured left/top still assume the full size (a left shift). */
/* 0x0 until placeAvatarOverlay sizes it (inline) on the next frame: a new
   overlay would otherwise paint once at the image's natural size, which is
   what flashed a giant decoration over the window when a message started a
   new group. */
.zam-pd-avatar {
    position: absolute;
    width: 0;
    height: 0;
    max-width: none;
    max-height: none;
    object-fit: contain;
    pointer-events: none;
}
/* The overhang still counted as scrollable overflow: on the timeline's last
   message group, when shorter than the decoration, it grew the scroll height
   and the bottom-anchored timeline pushed that message up off the composer.
   Layout containment turns the anchor's overflow into ink overflow: still
   painted, no longer scrollable. */
[data-zam-region="timeline"] :has(> [data-pd-avatar]) {
    contain: layout;
}
.zam-pd-frame {
    position: absolute;
    left: 50%;
    width: 100%;
    max-width: none;
    pointer-events: none;
}
/* Frames hug the card edge by default; dressCard replaces that with
   design-grid compositing (see the FRAME_OVERFLOW_* constants) whenever
   the card width is known. */
.zam-pd-frame--top {
    bottom: 100%;
    transform: translateX(-50%);
}
.zam-pd-frame--bottom {
    top: 100%;
    transform: translateX(-50%);
}
/* Above the mobile bottom sheet (z-index 50), as its fixed sibling. */
.zam-pd-frame--sheet {
    position: fixed;
    z-index: 50;
}
.zam-pd-effect {
    position: absolute;
    z-index: 1;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    pointer-events: none;
}
/* Account panel buttons over a nameplate: a frosted backdrop in the theme's
   background colour while hovered (dark in dark themes, white in light),
   for mouse pointers only so a tap on a touch screen doesn't leave it on. */
@media (hover: hover) and (pointer: fine) {
    [data-pd-dim]:hover {
        background-color: rgba(0, 0, 0, 0.55) !important;
        background-color: color-mix(in srgb, var(--zam-bg) 55%, transparent) !important;
        backdrop-filter: blur(4px);
        -webkit-backdrop-filter: blur(4px);
    }
}
/* Contrast over nameplates: behind each run of text (markNameplateText), the
   same frosted backdrop as the account panel's button hover ([data-pd-dim]):
   the theme's background colour, blurred, so it is dark in dark themes and
   white in light ones and the theme's own text colours read on it. The rest of the plate shows untouched. Text hugs its content (fit-content, whatever its tag or flex sizing);
   sideways padding is cancelled by a negative margin, so nothing moves, and
   stacked lines' boxes meet without overlapping. */
[data-pd-np-text] {
    background-color: rgba(0, 0, 0, 0.55);
    background-color: color-mix(in srgb, var(--zam-bg) 55%, transparent);
    backdrop-filter: blur(4px);
    -webkit-backdrop-filter: blur(4px);
    padding-inline: 4px;
    margin-inline: -4px;
    border-radius: 4px;
    -webkit-box-decoration-break: clone;
    box-decoration-break: clone;
}
[data-pd-np-text="top"] {
    border-end-start-radius: 0;
    border-end-end-radius: 0;
}
[data-pd-np-text="next"] {
    border-start-start-radius: 0;
}
[data-pd-np-text] {
    width: fit-content !important;
    max-width: calc(100% + 8px) !important;
    flex-grow: 0 !important;
}
.zam-pd-nameplate-video {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    pointer-events: none;
}
/* The selected DM row paints an opaque gradient on its inner button, which
   hid the nameplate on the wrapper behind it. See-through instead, keeping
   the accent bar. */
[data-zam-region="room-list"] [data-room-id][style*="background-image"] button[style*="border-inline-start"],
[data-zam-region="room-list"] [data-room-id]:has(> [data-pd-nameplate-video]) button[style*="border-inline-start"] {
    background: linear-gradient(to var(--end-side), rgba(0, 0, 0, 0.15) 85%, transparent) !important;
    background: linear-gradient(to var(--end-side), color-mix(in srgb, var(--zam-bg-selected) 20%, transparent) 85%, transparent) !important;
}
`;

// src/profile-decorations/main.ts
var stopAll = null;
var ALWAYS_ANIMATE_KEY = "alwaysAnimate";
// Mirrors manifest.json's `settings`, so get() has its default before any edit.
var SETTINGS = [
  {
    key: ALWAYS_ANIMATE_KEY,
    type: "toggle",
    label: "Always animate",
    default: false,
    description: "Play animated avatar decorations and video nameplates all the time, instead of only while you hover their row or message. Overrides your system's reduce-motion setting, which otherwise keeps them still even on hover."
  }
];
function onload(zam) {
  try {
    zam.settings?.define?.(SETTINGS);
  } catch {
  }
  const store = new DecorationStore(zam);
  try {
    store.loadOwn();
  } catch (error) {
    console.warn("[profile-decorations] could not load decorations", error);
  }
  const styles = zam.ui.addStyles(PROFILE_DECORATIONS_CSS);
  const stopAccount = installAccountSection(zam, store);
  const stopOverlays = installOverlays(zam, store);
  const stopProfile = installProfileSection(zam, store);
  try {
    store.republishOwn();
  } catch (error) {
    console.warn(
      "[profile-decorations] could not publish decorations",
      error
    );
  }
  stopAll?.();
  stopAll = () => {
    for (const stop of [stopProfile, stopOverlays, stopAccount]) {
      try {
        stop();
      } catch {
      }
    }
    try {
      styles.dispose();
    } catch {
    }
    stopAll = null;
  };
}
function onunload() {
  try {
    stopAll?.();
  } catch {
  }
  stopAll = null;
}
var plugin = { onload, onunload };
var main_default = plugin;
export {
  main_default as default,
  onload,
  onunload
};
