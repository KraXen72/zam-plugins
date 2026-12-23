// A small TLS 1.3 client over one of Zam's raw sockets, enough to read public
// files from a server that sends no CORS headers. It does NOT check the
// server's certificate: whoever uses it must check what arrives (fetch.js
// compares every piece with a known SHA-256) and must send nothing private.
const TL_SUBTLE = () => globalThis.crypto.subtle;
const tlBytes = (...parts) => {
  const all = parts.map((p) => (typeof p === "string" ? new TextEncoder().encode(p) : p));
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) { out.set(p, at); at += p.length; }
  return out;
};
const tlSized = (width, ...parts) => {
  const body = tlBytes(...parts), head = new Uint8Array(width);
  for (let i = 0; i < width; i++) head[width - 1 - i] = (body.length >>> (8 * i)) & 255;
  return tlBytes(head, body);
};
const tlHash = async (x) => new Uint8Array(await TL_SUBTLE().digest("SHA-256", x));
async function tlMac(key, x) {
  const k = await TL_SUBTLE().importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await TL_SUBTLE().sign("HMAC", k, x));
}
const tlExpand = async (secret, label, context, length) =>
  (await tlMac(secret, tlBytes([0, length], tlSized(1, `tls13 ${label}`), tlSized(1, context), [1]))).slice(0, length);

// One direction's keys.
async function tlKeys(secret, use) {
  const key = await TL_SUBTLE().importKey("raw", await tlExpand(secret, "key", [], 16), "AES-GCM", false, [use]);
  const iv = await tlExpand(secret, "iv", [], 12);
  let n = 0;
  return {
    key,
    next() {
      const nonce = iv.slice();
      for (let i = 0, v = n++; i < 6; i++, v = Math.floor(v / 256)) nonce[11 - i] ^= v % 256;
      return nonce;
    },
  };
}

function tlHello(host, share) {
  const ext = (type, ...body) => tlBytes([type >> 8, type & 255], tlSized(2, ...body));
  const random = globalThis.crypto.getRandomValues(new Uint8Array(64));
  const body = tlBytes(
    [3, 3], random.slice(0, 32), tlSized(1, random.slice(32)),
    [0, 2, 0x13, 0x01], // TLS_AES_128_GCM_SHA256
    [1, 0],
    tlSized(2,
      ext(0, tlSized(2, [0], tlSized(2, host))),
      ext(10, tlSized(2, [0, 0x17])), // P-256
      ext(13, tlSized(2, [4, 3, 8, 4, 4, 1, 5, 3, 8, 5, 5, 1, 8, 6, 6, 1])),
      ext(16, tlSized(2, tlSized(1, "http/1.1"))),
      ext(43, tlSized(1, [3, 4])),
      ext(51, tlSized(2, [0, 0x17], tlSized(2, share)))),
  );
  return tlBytes([1], tlSized(3, body));
}

// The server's P-256 key out of its hello.
function tlServerShare(m) {
  if (m[0] !== 2) throw new Error("The server did not answer as expected.");
  let at = 4 + 2 + 32;
  at += 1 + m[at] + 2 + 1; // session id, cipher, compression
  const end = at + 2 + m[at] * 256 + m[at + 1];
  for (at += 2; at < end; ) {
    const type = m[at] * 256 + m[at + 1], size = m[at + 2] * 256 + m[at + 3];
    if (type === 51 && size === 69) return m.slice(at + 8, at + 4 + size);
    at += 4 + size;
  }
  throw new Error("The server offers no key this client can use.");
}

const TL_IDLE = 25000;

// `connect(host, port)` is zam.network.connectTcp. Resolves to
// { write(bytes), read() -> bytes, close() }.
export async function tlConnect(connect, host) {
  const socket = await connect(host, 443);
  const queue = [];
  let held = 0, wake = null, over = null;
  const stir = () => { const w = wake; wake = null; w?.(); };
  socket.onData((d) => { queue.push(d); held += d.length; stir(); });
  socket.onClose((e) => { over = new Error(e || "The server closed the connection."); stir(); });
  const close = () => { over ??= new Error("The connection was closed."); socket.close(); stir(); };
  const take = async (n) => {
    while (held < n) {
      if (over) throw over;
      let timer;
      await new Promise((res) => { wake = res; timer = setTimeout(() => { over ??= new Error("The server stopped answering."); stir(); }, TL_IDLE); });
      clearTimeout(timer);
    }
    held -= n;
    const out = new Uint8Array(n);
    for (let at = 0; at < n; ) {
      const d = queue[0], k = Math.min(d.length, n - at);
      out.set(d.subarray(0, k), at);
      at += k;
      if (k === d.length) queue.shift(); else queue[0] = d.subarray(k);
    }
    return out;
  };
  let reading = null, writing = null;
  const record = async () => {
    for (;;) {
      const head = await take(5), body = await take(head[3] * 256 + head[4]);
      if (head[0] === 20) continue;
      if (head[0] === 21 && !reading) throw new Error(`The server refused the connection (${body[1]}).`);
      if (!reading || head[0] !== 23) return { type: head[0], body };
      const open = new Uint8Array(await TL_SUBTLE().decrypt({ name: "AES-GCM", iv: reading.next(), additionalData: head }, reading.key, body));
      let end = open.length - 1;
      while (end > 0 && open[end] === 0) end--;
      return { type: open[end], body: open.subarray(0, end) };
    }
  };
  const send = async (type, x) => {
    const inner = tlBytes(x, [type]), size = inner.length + 16;
    const head = new Uint8Array([23, 3, 3, size >> 8, size & 255]);
    const shut = await TL_SUBTLE().encrypt({ name: "AES-GCM", iv: writing.next(), additionalData: head }, writing.key, inner);
    await socket.write(tlBytes(head, new Uint8Array(shut)));
  };
  try {
    const mine = await TL_SUBTLE().generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
    const hello = tlHello(host, new Uint8Array(await TL_SUBTLE().exportKey("raw", mine.publicKey)));
    await socket.write(tlBytes([22, 3, 1], tlSized(2, hello)));
    let said = new Uint8Array(0);
    const message = async () => {
      while (said.length < 4 || said.length < 4 + said[1] * 65536 + said[2] * 256 + said[3]) {
        const r = await record();
        if (r.type !== 22) throw new Error("The server refused the connection.");
        said = tlBytes(said, r.body);
        if (said.length > 1 << 18) throw new Error("The server's answer is too long.");
      }
      const n = 4 + said[1] * 65536 + said[2] * 256 + said[3], m = said.slice(0, n);
      said = said.slice(n);
      return m;
    };
    const first = await message();
    const theirs = await TL_SUBTLE().importKey("raw", tlServerShare(first), { name: "ECDH", namedCurve: "P-256" }, false, []);
    const shared = new Uint8Array(await TL_SUBTLE().deriveBits({ name: "ECDH", public: theirs }, mine.privateKey, 256));
    let log = tlBytes(hello, first);
    const zero = new Uint8Array(32), none = await tlHash(new Uint8Array(0));
    const agreed = await tlMac(await tlExpand(await tlMac(zero, zero), "derived", none, 32), shared);
    const h1 = await tlHash(log);
    const clientHand = await tlExpand(agreed, "c hs traffic", h1, 32);
    reading = await tlKeys(await tlExpand(agreed, "s hs traffic", h1, 32), "decrypt");
    for (let m; m?.[0] !== 20; ) { m = await message(); log = tlBytes(log, m); }
    const h2 = await tlHash(log);
    const master = await tlMac(await tlExpand(agreed, "derived", none, 32), zero);
    writing = await tlKeys(clientHand, "encrypt");
    const proof = await tlMac(await tlExpand(clientHand, "finished", [], 32), h2);
    await send(22, tlBytes([20], tlSized(3, proof)));
    reading = await tlKeys(await tlExpand(master, "s ap traffic", h2, 32), "decrypt");
    writing = await tlKeys(await tlExpand(master, "c ap traffic", h2, 32), "encrypt");
  } catch (e) {
    close();
    throw e;
  }
  return {
    close,
    write: (x) => send(23, x),
    async read() {
      for (;;) {
        const r = await record();
        if (r.type === 23) { if (r.body.length) return r.body; }
        else if (r.type === 21) throw new Error("The server closed the connection.");
        else if (r.type === 22 && r.body[0] === 24) throw new Error("The server changed its keys.");
      }
    },
  };
}

// GET of a part of a file; `seen(n)` hears of bytes as they arrive.
export async function tlRange(line, host, path, from, to, seen) {
  await line.write(new TextEncoder().encode(`GET ${path} HTTP/1.1\r\nHost: ${host}\r\nRange: bytes=${from}-${to - 1}\r\nAccept-Encoding: identity\r\nUser-Agent: teto-tts\r\nConnection: keep-alive\r\n\r\n`));
  let head = new Uint8Array(0), end = -1;
  while (end < 0) {
    head = tlBytes(head, await line.read());
    for (let i = 0; i + 3 < head.length; i++) if (head[i] === 13 && head[i + 1] === 10 && head[i + 2] === 13 && head[i + 3] === 10) { end = i + 4; break; }
    if (end < 0 && head.length > 65536) throw new Error("The server's answer is too long.");
  }
  const text = new TextDecoder("latin1").decode(head.subarray(0, end));
  const status = Number(/^HTTP\/1\.\d (\d+)/.exec(text)?.[1]);
  if (status !== 206) throw new Error(`HTTP ${status || "error"} from ${host}`);
  if (Number(/\r\ncontent-length: *(\d+)/i.exec(text)?.[1]) !== to - from) throw new Error("The server sent another part than asked for.");
  const out = new Uint8Array(to - from);
  let at = head.length - end;
  if (at > out.length) throw new Error("The server sent too much.");
  out.set(head.subarray(end));
  seen?.(at);
  while (at < out.length) {
    const d = await line.read();
    if (at + d.length > out.length) throw new Error("The server sent too much.");
    out.set(d, at);
    at += d.length;
    seen?.(d.length);
  }
  return out;
}
