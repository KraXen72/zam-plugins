// src/whisper/src/decode.ts
async function decodeTo16kMono(blob) {
  const bytes = await blob.arrayBuffer();
  const ctx = new OfflineAudioContext(1, 1, 16e3);
  const audio = await ctx.decodeAudioData(bytes);
  const out = new Float32Array(audio.length);
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const ch = audio.getChannelData(c);
    for (let i = 0; i < out.length; i++) out[i] += ch[i];
  }
  if (audio.numberOfChannels > 1)
    for (let i = 0; i < out.length; i++) out[i] /= audio.numberOfChannels;
  return out;
}

// src/whisper/src/model.ts
var MODEL_FILES = [
  "config.json",
  "generation_config.json",
  "preprocessor_config.json",
  "tokenizer.json",
  "tokenizer_config.json",
  "onnx/encoder_model_quantized.onnx",
  "onnx/decoder_model_merged_quantized.onnx"
];
var assetPath = (file) => `assets/model/${file}`;

// src/plugin-i18n/index.ts
var pluralLanguage = (language) => language === "aii" ? "en" : language;
function translator(catalogues, tag = globalThis.document?.documentElement.lang ?? "") {
  const base = tag.toLowerCase().split("-")[0];
  const language = Object.hasOwn(catalogues, base) ? base : "en";
  const plurals = new Intl.PluralRules(pluralLanguage(language));
  return (key, params = {}) => {
    const message = catalogues[language][key] ?? catalogues.en[key];
    const text = typeof message === "string" ? message : message[plurals.select(Number(params.count))] ?? message.other ?? "";
    return text.replace(
      /\{(\w+)\}/g,
      (whole, name) => name in params ? String(params[name]) : whole
    );
  };
}

// src/whisper/src/strings.ts
var MESSAGES = {
  en: {
    transcribe: "Transcribe",
    hideTranscript: "Hide transcript",
    transcribing: "Transcribing\u2026",
    downloadingModel: "Downloading the speech model (about 80 MB), once.",
    noSpeech: "(no speech found)",
    couldntTranscribe: "Couldn't transcribe: {error}",
    tooLong: "too long to transcribe here"
  },
  aii: {
    transcribe: "\u071F\u072C\u0718\u0712 \u0729\u0720\u0710",
    hideTranscript: "\u071B\u072B\u071D \u071F\u072C\u0712\u0710 \u0715\u0729\u0720\u0710",
    transcribing: "\u0712\u071F\u072C\u0712\u0710 \u0715\u0729\u0720\u0710\u2026",
    downloadingModel: "\u0712\u0710\u071A\u072C\u0710 \u0721\u0718\u0715\u071D\u0720 \u0715\u0729\u0720\u0710 (\u0729\u0718\u072A\u0712\u0710 \u0720 80 MB)\u060C \u0712\u0723 \u071A\u0715 \u0719\u0712\u0722\u0710.",
    noSpeech: "(\u0720\u0710 \u0726\u071D\u072B\u0710 \u0721\u072B\u071F\u071A\u0710 \u0721\u0721\u0720\u0720\u0710)",
    couldntTranscribe: "\u071F\u072C\u0712\u0710 \u0715\u0729\u0720\u0710 \u0720\u0710 \u0726\u0720\u071A\u0720\u0717: {error}",
    tooLong: "\u071D\u072A\u071D\u071F\u0710 \u071D\u0720\u0717 \u071D\u072C\u071D\u072A \u0729\u0710 \u071F\u072C\u0712\u0710 \u0717\u072A\u071F\u0710"
  },
  de: {
    transcribe: "Transkribieren",
    hideTranscript: "Transkript ausblenden",
    transcribing: "Wird transkribiert\u2026",
    downloadingModel: "Sprachmodell wird heruntergeladen (etwa 80 MB), einmalig.",
    noSpeech: "(keine Sprache gefunden)",
    couldntTranscribe: "Transkription fehlgeschlagen: {error}",
    tooLong: "zu lang f\xFCr die Transkription hier"
  },
  es: {
    transcribe: "Transcribir",
    hideTranscript: "Ocultar transcripci\xF3n",
    transcribing: "Transcribiendo\u2026",
    downloadingModel: "Descargando el modelo de voz (unos 80 MB), solo la primera vez.",
    noSpeech: "(no se ha encontrado voz)",
    couldntTranscribe: "No se pudo transcribir: {error}",
    tooLong: "demasiado largo para transcribirlo aqu\xED"
  },
  fr: {
    transcribe: "Transcrire",
    hideTranscript: "Masquer la transcription",
    transcribing: "Transcription en cours\u2026",
    downloadingModel: "T\xE9l\xE9chargement du mod\xE8le de reconnaissance vocale (environ 80 Mo), une seule fois.",
    noSpeech: "(aucune parole d\xE9tect\xE9e)",
    couldntTranscribe: "Transcription impossible : {error}",
    tooLong: "trop long pour \xEAtre transcrit ici"
  },
  ja: {
    transcribe: "\u6587\u5B57\u8D77\u3053\u3057",
    hideTranscript: "\u6587\u5B57\u8D77\u3053\u3057\u3092\u96A0\u3059",
    transcribing: "\u6587\u5B57\u8D77\u3053\u3057\u4E2D\u2026",
    downloadingModel: "\u97F3\u58F0\u8A8D\u8B58\u30E2\u30C7\u30EB\uFF08\u7D0480 MB\uFF09\u3092\u30C0\u30A6\u30F3\u30ED\u30FC\u30C9\u3057\u3066\u3044\u307E\u3059\u3002\u521D\u56DE\u306E\u307F\u3067\u3059\u3002",
    noSpeech: "\uFF08\u97F3\u58F0\u304C\u898B\u3064\u304B\u308A\u307E\u305B\u3093\u3067\u3057\u305F\uFF09",
    couldntTranscribe: "\u6587\u5B57\u8D77\u3053\u3057\u3067\u304D\u307E\u305B\u3093\u3067\u3057\u305F: {error}",
    tooLong: "\u3053\u3053\u3067\u6587\u5B57\u8D77\u3053\u3057\u3059\u308B\u306B\u306F\u9577\u3059\u304E\u307E\u3059"
  },
  pt: {
    transcribe: "Transcrever",
    hideTranscript: "Ocultar transcri\xE7\xE3o",
    transcribing: "Transcrevendo\u2026",
    downloadingModel: "Baixando o modelo de fala (cerca de 80 MB), uma \xFAnica vez.",
    noSpeech: "(nenhuma fala encontrada)",
    couldntTranscribe: "N\xE3o foi poss\xEDvel transcrever: {error}",
    tooLong: "longo demais para transcrever aqui"
  },
  ru: {
    transcribe: "\u0420\u0430\u0441\u0448\u0438\u0444\u0440\u043E\u0432\u0430\u0442\u044C",
    hideTranscript: "\u0421\u043A\u0440\u044B\u0442\u044C \u0440\u0430\u0441\u0448\u0438\u0444\u0440\u043E\u0432\u043A\u0443",
    transcribing: "\u0420\u0430\u0441\u0448\u0438\u0444\u0440\u043E\u0432\u043A\u0430\u2026",
    downloadingModel: "\u0417\u0430\u0433\u0440\u0443\u0437\u043A\u0430 \u043C\u043E\u0434\u0435\u043B\u0438 \u0440\u0430\u0441\u043F\u043E\u0437\u043D\u0430\u0432\u0430\u043D\u0438\u044F \u0440\u0435\u0447\u0438 (\u043E\u043A\u043E\u043B\u043E 80 \u041C\u0411), \u0442\u043E\u043B\u044C\u043A\u043E \u043E\u0434\u0438\u043D \u0440\u0430\u0437.",
    noSpeech: "(\u0440\u0435\u0447\u044C \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u0430)",
    couldntTranscribe: "\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0440\u0430\u0441\u0448\u0438\u0444\u0440\u043E\u0432\u0430\u0442\u044C: {error}",
    tooLong: "\u0441\u043B\u0438\u0448\u043A\u043E\u043C \u0434\u043B\u0438\u043D\u043D\u043E\u0435 \u0434\u043B\u044F \u0440\u0430\u0441\u0448\u0438\u0444\u0440\u043E\u0432\u043A\u0438 \u0437\u0434\u0435\u0441\u044C"
  },
  uk: {
    transcribe: "\u0420\u043E\u0437\u0448\u0438\u0444\u0440\u0443\u0432\u0430\u0442\u0438",
    hideTranscript: "\u041F\u0440\u0438\u0445\u043E\u0432\u0430\u0442\u0438 \u0440\u043E\u0437\u0448\u0438\u0444\u0440\u043E\u0432\u043A\u0443",
    transcribing: "\u0420\u043E\u0437\u0448\u0438\u0444\u0440\u043E\u0432\u043A\u0430\u2026",
    downloadingModel: "\u0417\u0430\u0432\u0430\u043D\u0442\u0430\u0436\u0435\u043D\u043D\u044F \u043C\u043E\u0434\u0435\u043B\u0456 \u0440\u043E\u0437\u043F\u0456\u0437\u043D\u0430\u0432\u0430\u043D\u043D\u044F \u043C\u043E\u0432\u043B\u0435\u043D\u043D\u044F (\u0431\u043B\u0438\u0437\u044C\u043A\u043E 80 \u041C\u0411), \u043B\u0438\u0448\u0435 \u043E\u0434\u0438\u043D \u0440\u0430\u0437.",
    noSpeech: "(\u043C\u043E\u0432\u043B\u0435\u043D\u043D\u044F \u043D\u0435 \u0437\u043D\u0430\u0439\u0434\u0435\u043D\u043E)",
    couldntTranscribe: "\u041D\u0435 \u0432\u0434\u0430\u043B\u043E\u0441\u044F \u0440\u043E\u0437\u0448\u0438\u0444\u0440\u0443\u0432\u0430\u0442\u0438: {error}",
    tooLong: "\u0437\u0430\u043D\u0430\u0434\u0442\u043E \u0434\u043E\u0432\u0433\u0435 \u0434\u043B\u044F \u0440\u043E\u0437\u0448\u0438\u0444\u0440\u0443\u0432\u0430\u043D\u043D\u044F \u0442\u0443\u0442"
  },
  zh: {
    transcribe: "\u8F6C\u5F55",
    hideTranscript: "\u9690\u85CF\u8F6C\u5F55",
    transcribing: "\u6B63\u5728\u8F6C\u5F55\u2026",
    downloadingModel: "\u6B63\u5728\u4E0B\u8F7D\u8BED\u97F3\u6A21\u578B\uFF08\u7EA6 80 MB\uFF09\uFF0C\u4EC5\u9700\u4E00\u6B21\u3002",
    noSpeech: "\uFF08\u672A\u68C0\u6D4B\u5230\u8BED\u97F3\uFF09",
    couldntTranscribe: "\u65E0\u6CD5\u8F6C\u5F55\uFF1A{error}",
    tooLong: "\u6B64\u5904\u65E0\u6CD5\u8F6C\u5F55\uFF0C\u65F6\u957F\u8FC7\u957F"
  }
};
var t = translator(MESSAGES);

// src/whisper/src/main.ts
var ASSETS = {
  worker: "assets/worker.js",
  ortGlue: "assets/ort-wasm-simd-threaded.asyncify.mjs",
  ortWasm: "assets/ort-wasm-simd-threaded.asyncify.wasm"
};
var IDLE_MS = 6e4;
var KEEP = 300;
var MAX_SECONDS = 15 * 60;
var INIT = 0;
var Recognizer = class {
  constructor(zam) {
    this.zam = zam;
  }
  worker = null;
  ready = null;
  urls = [];
  pending = /* @__PURE__ */ new Map();
  nextId = 1;
  idle;
  async start() {
    const url = async (path, type) => {
      const u = await this.zam.assets.url(path, type);
      this.urls.push(u);
      return u;
    };
    const [workerUrl, ortGlue, ortWasm] = await Promise.all([
      url(ASSETS.worker, "text/javascript"),
      url(ASSETS.ortGlue, "text/javascript"),
      url(ASSETS.ortWasm, "application/wasm")
    ]);
    const files = {};
    for (const f of MODEL_FILES)
      files[f] = await url(
        assetPath(f),
        f.endsWith(".json") ? "application/json" : "application/octet-stream"
      );
    const w = new Worker(workerUrl, { type: "module" });
    this.worker = w;
    w.onmessage = (e) => this.onMessage(e.data);
    w.onerror = (e) => this.fail(new Error(e.message || "worker failed"));
    await new Promise((resolve, reject) => {
      this.pending.set(INIT, { resolve: () => resolve(), reject });
      const init = { type: "init", files, ortGlue, ortWasm };
      w.postMessage(init);
    });
    return w;
  }
  onMessage(m) {
    if (m.type === "ready") {
      this.pending.get(INIT)?.resolve("");
      this.pending.delete(INIT);
    } else if (m.type === "result") {
      this.pending.get(m.id)?.resolve(m.text);
      this.pending.delete(m.id);
    } else {
      const id = m.id ?? INIT;
      const p = this.pending.get(id);
      this.pending.delete(id);
      p?.reject(new Error(m.message));
    }
  }
  fail(err) {
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
    this.stop();
  }
  /** Whether the model is on the device already. */
  async cached() {
    const files = [
      ASSETS.worker,
      ASSETS.ortWasm,
      ...MODEL_FILES.map(assetPath)
    ];
    for (const f of files)
      if (!await this.zam.assets.cached(f)) return false;
    return true;
  }
  async transcribe(samples) {
    clearTimeout(this.idle);
    this.ready ??= this.start().catch((e) => {
      this.ready = null;
      this.stop();
      throw e;
    });
    const w = await this.ready;
    const id = this.nextId++;
    try {
      return await new Promise((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        const m = { type: "transcribe", id, samples };
        w.postMessage(m, [samples.buffer]);
      });
    } finally {
      this.idle = setTimeout(() => this.stop(), IDLE_MS);
    }
  }
  stop() {
    clearTimeout(this.idle);
    this.worker?.terminate();
    this.worker = null;
    this.ready = null;
    for (const u of this.urls) URL.revokeObjectURL(u);
    this.urls = [];
  }
};
var cleanup = null;
var plugin = {
  onload(zam) {
    const recognizer = new Recognizer(zam);
    const key = (roomId, eventId) => `${roomId}|${eventId}`;
    const stored = zam.storage.get(
      "transcripts",
      {}
    );
    const entries = new Map(
      Object.entries(stored).map(([k, text]) => [
        k,
        { status: "done", text }
      ])
    );
    const persist = () => {
      const done = [...entries].filter(([, e]) => e.status === "done");
      zam.storage.set(
        "transcripts",
        Object.fromEntries(
          done.slice(-KEEP).map(([k, e]) => [k, e.text])
        )
      );
    };
    const statusOf = (ctx) => entries.get(key(ctx.roomId, ctx.eventId))?.status;
    let chain = Promise.resolve();
    const run = async (roomId, eventId) => {
      const k = key(roomId, eventId);
      entries.set(k, { status: "busy", text: "" });
      zam.messages.refresh();
      try {
        const { blob } = await zam.matrix.getMedia(roomId, eventId);
        const samples = await decodeTo16kMono(blob);
        if (samples.length > MAX_SECONDS * 16e3)
          throw new Error(t("tooLong"));
        const text = await recognizer.transcribe(samples);
        entries.set(k, { status: "done", text });
        persist();
      } catch (e) {
        console.error("[whisper] transcription failed", e);
        entries.set(k, {
          status: "error",
          text: t("couldntTranscribe", { error: e instanceof Error ? e.message : String(e) })
        });
      }
      zam.messages.refresh();
    };
    const disposables = [
      zam.messages.addAction({
        id: "transcribe",
        label: t("transcribe"),
        when: (ctx) => ctx.msgtype === "m.audio" && statusOf(ctx) !== "busy" && statusOf(ctx) !== "done",
        onSelect: async (ctx) => {
          if (!await recognizer.cached())
            zam.ui.notify({
              title: t("transcribe"),
              body: t("downloadingModel")
            });
          chain = chain.then(() => run(ctx.roomId, ctx.eventId));
        }
      }),
      zam.messages.addAction({
        id: "hide-transcript",
        label: t("hideTranscript"),
        when: (ctx) => ctx.msgtype === "m.audio" && (statusOf(ctx) === "done" || statusOf(ctx) === "error"),
        onSelect: (ctx) => {
          entries.delete(key(ctx.roomId, ctx.eventId));
          persist();
          zam.messages.refresh();
        }
      }),
      zam.messages.annotate((ctx) => {
        const e = entries.get(key(ctx.roomId, ctx.eventId));
        if (!e) return null;
        return e.status === "busy" ? { text: t("transcribing"), busy: true } : { text: e.text || t("noSpeech") };
      })
    ];
    cleanup = () => {
      for (const d of disposables) d.dispose();
      recognizer.stop();
    };
  },
  onunload() {
    cleanup?.();
    cleanup = null;
  }
};
var main_default = plugin;
export {
  main_default as default
};
