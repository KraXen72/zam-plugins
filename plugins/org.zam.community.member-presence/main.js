// src/member-presence/presenceText.ts
// Text the user sees. Zam picks the language from <html lang>.
var MESSAGES = {
  en: {
    "presence.online": "Online",
    "presence.away": "Away",
    "presence.offline": "Offline",
    "activity.activeNow": "Active now",
    "activity.lastActiveJustNow": "Last active just now",
    "activity.lastActiveMinutes": { one: "Last active {count} minute ago", other: "Last active {count} minutes ago" },
    "activity.lastActiveHours": { one: "Last active {count} hour ago", other: "Last active {count} hours ago" },
    "activity.lastActiveDays": { one: "Last active {count} day ago", other: "Last active {count} days ago" },
    "activity.lastActiveOn": "Last active {date}",
    "status.line": "Status: {status}",
    "badge.listening": "Listening",
    "badge.playing": "Playing",
    "music.listeningToBy": "Listening to {track} by {artist}",
    "music.listeningTo": "Listening to {track}",
    "music.album": "On {album}",
    "music.player": "Via {player}",
    "music.progress": "{elapsed} of {total}",
    "music.startingSoon": "Starting soon",
    "activity.playing": "Playing {name}",
    "activity.startedJustNow": "Started just now",
    "activity.forMinutes": { one: "For {count} minute", other: "For {count} minutes" },
    "activity.forHours": { one: "For {count} hour", other: "For {count} hours" },
    "activity.minutesLeft": { one: "{count} minute left", other: "{count} minutes left" },
  },
  aii: {
    "presence.online": "ܐܘܢܠܐܝܢ",
    "presence.away": "ܠܐ ܦܥܝܠܐ",
    "presence.offline": "ܐܘܦܠܐܝܢ",
    "activity.activeNow": "ܦܥܝܠܐ ܗܫܐ",
    "activity.lastActiveJustNow": "ܦܥܝܠܐ ܐܚܪܝܐ ܙܒܢܐ: ܗܫܐ",
    "activity.lastActiveMinutes": { one: "ܦܥܝܠܐ ܐܚܪܝܐ ܙܒܢܐ: ܩܡ {count} ܕܩܝܩܐ", other: "ܦܥܝܠܐ ܐܚܪܝܐ ܙܒܢܐ: ܩܡ {count} ܕܩܝ̈ܩܐ" },
    "activity.lastActiveHours": { one: "ܦܥܝܠܐ ܐܚܪܝܐ ܙܒܢܐ: ܩܡ {count} ܫܥܬܐ", other: "ܦܥܝܠܐ ܐܚܪܝܐ ܙܒܢܐ: ܩܡ {count} ܫܥ̈ܐ" },
    "activity.lastActiveDays": { one: "ܦܥܝܠܐ ܐܚܪܝܐ ܙܒܢܐ: ܩܡ {count} ܝܘܡܐ", other: "ܦܥܝܠܐ ܐܚܪܝܐ ܙܒܢܐ: ܩܡ {count} ܝܘܡ̈ܢܐ" },
    "activity.lastActiveOn": "ܦܥܝܠܐ ܐܚܪܝܐ ܙܒܢܐ: {date}",
    "status.line": "ܐܝܟܢܝܘܬܐ: {status}",
    "badge.listening": "ܒܫܡܥܐ",
    "badge.playing": "ܒܛܥܠܐ",
    "music.listeningToBy": "ܒܫܡܥܐ {track} ܕ {artist}",
    "music.listeningTo": "ܒܫܡܥܐ {track}",
    "music.album": "ܐܠܒܘܡ: {album}",
    "music.player": "ܒܝܕ {player}",
    "music.progress": "{elapsed} ܡܢ {total}",
    "music.startingSoon": "ܒܕ ܫܪܐ ܩܪܝܒܐܝܬ",
    "activity.playing": "ܒܛܥܠܐ {name}",
    "activity.startedJustNow": "ܫܘܪܝܠܗ ܗܫܐ",
    "activity.forMinutes": { one: "ܩܐ {count} ܕܩܝܩܐ", other: "ܩܐ {count} ܕܩܝ̈ܩܐ" },
    "activity.forHours": { one: "ܩܐ {count} ܫܥܬܐ", other: "ܩܐ {count} ܫܥ̈ܐ" },
    "activity.minutesLeft": { one: "{count} ܕܩܝܩܐ ܦܝܫܬܐ", other: "{count} ܕܩܝ̈ܩܐ ܦܝܫ̈ܐ" },
  },
  de: {
    "presence.online": "Online",
    "presence.away": "Abwesend",
    "presence.offline": "Offline",
    "activity.activeNow": "Gerade aktiv",
    "activity.lastActiveJustNow": "Zuletzt aktiv gerade eben",
    "activity.lastActiveMinutes": { one: "Zuletzt aktiv vor {count} Minute", other: "Zuletzt aktiv vor {count} Minuten" },
    "activity.lastActiveHours": { one: "Zuletzt aktiv vor {count} Stunde", other: "Zuletzt aktiv vor {count} Stunden" },
    "activity.lastActiveDays": { one: "Zuletzt aktiv vor {count} Tag", other: "Zuletzt aktiv vor {count} Tagen" },
    "activity.lastActiveOn": "Zuletzt aktiv am {date}",
    "status.line": "Status: {status}",
    "badge.listening": "Hört zu",
    "badge.playing": "Spielt",
    "music.listeningToBy": "Hört {track} von {artist}",
    "music.listeningTo": "Hört {track}",
    "music.album": "Auf {album}",
    "music.player": "Über {player}",
    "music.progress": "{elapsed} von {total}",
    "music.startingSoon": "Gleich geht's los",
    "activity.playing": "Spielt {name}",
    "activity.startedJustNow": "Gerade gestartet",
    "activity.forMinutes": { one: "Seit {count} Minute", other: "Seit {count} Minuten" },
    "activity.forHours": { one: "Seit {count} Stunde", other: "Seit {count} Stunden" },
    "activity.minutesLeft": { one: "Noch {count} Minute", other: "Noch {count} Minuten" },
  },
  es: {
    "presence.online": "En línea",
    "presence.away": "Ausente",
    "presence.offline": "Desconectado",
    "activity.activeNow": "Activo ahora",
    "activity.lastActiveJustNow": "Última actividad ahora mismo",
    "activity.lastActiveMinutes": { one: "Última actividad hace {count} minuto", many: "Última actividad hace {count} minutos", other: "Última actividad hace {count} minutos" },
    "activity.lastActiveHours": { one: "Última actividad hace {count} hora", many: "Última actividad hace {count} horas", other: "Última actividad hace {count} horas" },
    "activity.lastActiveDays": { one: "Última actividad hace {count} día", many: "Última actividad hace {count} días", other: "Última actividad hace {count} días" },
    "activity.lastActiveOn": "Última actividad el {date}",
    "status.line": "Estado: {status}",
    "badge.listening": "Escuchando",
    "badge.playing": "Jugando",
    "music.listeningToBy": "Escuchando {track} de {artist}",
    "music.listeningTo": "Escuchando {track}",
    "music.album": "En {album}",
    "music.player": "Con {player}",
    "music.progress": "{elapsed} de {total}",
    "music.startingSoon": "Empieza pronto",
    "activity.playing": "Jugando a {name}",
    "activity.startedJustNow": "Empezó ahora mismo",
    "activity.forMinutes": { one: "Desde hace {count} minuto", many: "Desde hace {count} minutos", other: "Desde hace {count} minutos" },
    "activity.forHours": { one: "Desde hace {count} hora", many: "Desde hace {count} horas", other: "Desde hace {count} horas" },
    "activity.minutesLeft": { one: "Queda {count} minuto", many: "Quedan {count} minutos", other: "Quedan {count} minutos" },
  },
  fr: {
    "presence.online": "En ligne",
    "presence.away": "Absent",
    "presence.offline": "Hors ligne",
    "activity.activeNow": "Actif maintenant",
    "activity.lastActiveJustNow": "Dernière activité à l'instant",
    "activity.lastActiveMinutes": { one: "Dernière activité il y a {count} minute", many: "Dernière activité il y a {count} minutes", other: "Dernière activité il y a {count} minutes" },
    "activity.lastActiveHours": { one: "Dernière activité il y a {count} heure", many: "Dernière activité il y a {count} heures", other: "Dernière activité il y a {count} heures" },
    "activity.lastActiveDays": { one: "Dernière activité il y a {count} jour", many: "Dernière activité il y a {count} jours", other: "Dernière activité il y a {count} jours" },
    "activity.lastActiveOn": "Dernière activité le {date}",
    "status.line": "Statut : {status}",
    "badge.listening": "Écoute",
    "badge.playing": "Joue",
    "music.listeningToBy": "Écoute {track} de {artist}",
    "music.listeningTo": "Écoute {track}",
    "music.album": "Sur {album}",
    "music.player": "Via {player}",
    "music.progress": "{elapsed} sur {total}",
    "music.startingSoon": "Commence bientôt",
    "activity.playing": "Joue à {name}",
    "activity.startedJustNow": "Démarré à l'instant",
    "activity.forMinutes": { one: "Depuis {count} minute", many: "Depuis {count} minutes", other: "Depuis {count} minutes" },
    "activity.forHours": { one: "Depuis {count} heure", many: "Depuis {count} heures", other: "Depuis {count} heures" },
    "activity.minutesLeft": { one: "Encore {count} minute", many: "Encore {count} minutes", other: "Encore {count} minutes" },
  },
  ja: {
    "presence.online": "オンライン",
    "presence.away": "離席中",
    "presence.offline": "オフライン",
    "activity.activeNow": "アクティブ中",
    "activity.lastActiveJustNow": "最終アクティブ: たった今",
    "activity.lastActiveMinutes": { other: "最終アクティブ: {count} 分前" },
    "activity.lastActiveHours": { other: "最終アクティブ: {count} 時間前" },
    "activity.lastActiveDays": { other: "最終アクティブ: {count} 日前" },
    "activity.lastActiveOn": "最終アクティブ: {date}",
    "status.line": "ステータス: {status}",
    "badge.listening": "再生中",
    "badge.playing": "プレイ中",
    "music.listeningToBy": "{artist} の {track} を再生中",
    "music.listeningTo": "{track} を再生中",
    "music.album": "アルバム: {album}",
    "music.player": "{player} で再生",
    "music.progress": "{elapsed} / {total}",
    "music.startingSoon": "まもなく開始",
    "activity.playing": "{name} をプレイ中",
    "activity.startedJustNow": "たった今開始",
    "activity.forMinutes": { other: "{count} 分間" },
    "activity.forHours": { other: "{count} 時間" },
    "activity.minutesLeft": { other: "残り {count} 分" },
  },
  pt: {
    "presence.online": "Online",
    "presence.away": "Ausente",
    "presence.offline": "Offline",
    "activity.activeNow": "Ativo agora",
    "activity.lastActiveJustNow": "Última atividade agora mesmo",
    "activity.lastActiveMinutes": { one: "Última atividade há {count} minuto", many: "Última atividade há {count} minutos", other: "Última atividade há {count} minutos" },
    "activity.lastActiveHours": { one: "Última atividade há {count} hora", many: "Última atividade há {count} horas", other: "Última atividade há {count} horas" },
    "activity.lastActiveDays": { one: "Última atividade há {count} dia", many: "Última atividade há {count} dias", other: "Última atividade há {count} dias" },
    "activity.lastActiveOn": "Última atividade em {date}",
    "status.line": "Status: {status}",
    "badge.listening": "Ouvindo",
    "badge.playing": "Jogando",
    "music.listeningToBy": "Ouvindo {track} de {artist}",
    "music.listeningTo": "Ouvindo {track}",
    "music.album": "No álbum {album}",
    "music.player": "Via {player}",
    "music.progress": "{elapsed} de {total}",
    "music.startingSoon": "Começa em breve",
    "activity.playing": "Jogando {name}",
    "activity.startedJustNow": "Iniciado agora mesmo",
    "activity.forMinutes": { one: "Há {count} minuto", many: "Há {count} minutos", other: "Há {count} minutos" },
    "activity.forHours": { one: "Há {count} hora", many: "Há {count} horas", other: "Há {count} horas" },
    "activity.minutesLeft": { one: "Resta {count} minuto", many: "Restam {count} minutos", other: "Restam {count} minutos" },
  },
  ru: {
    "presence.online": "В сети",
    "presence.away": "Нет на месте",
    "presence.offline": "Не в сети",
    "activity.activeNow": "Сейчас в сети",
    "activity.lastActiveJustNow": "Был(а) в сети только что",
    "activity.lastActiveMinutes": { one: "Был(а) в сети {count} минуту назад", few: "Был(а) в сети {count} минуты назад", many: "Был(а) в сети {count} минут назад", other: "Был(а) в сети {count} минуты назад" },
    "activity.lastActiveHours": { one: "Был(а) в сети {count} час назад", few: "Был(а) в сети {count} часа назад", many: "Был(а) в сети {count} часов назад", other: "Был(а) в сети {count} часа назад" },
    "activity.lastActiveDays": { one: "Был(а) в сети {count} день назад", few: "Был(а) в сети {count} дня назад", many: "Был(а) в сети {count} дней назад", other: "Был(а) в сети {count} дня назад" },
    "activity.lastActiveOn": "Был(а) в сети {date}",
    "status.line": "Статус: {status}",
    "badge.listening": "Слушает",
    "badge.playing": "Играет",
    "music.listeningToBy": "Слушает «{track}» исполнителя {artist}",
    "music.listeningTo": "Слушает «{track}»",
    "music.album": "Альбом: {album}",
    "music.player": "Через {player}",
    "music.progress": "{elapsed} из {total}",
    "music.startingSoon": "Скоро начнётся",
    "activity.playing": "Играет в {name}",
    "activity.startedJustNow": "Начато только что",
    "activity.forMinutes": { one: "Уже {count} минуту", few: "Уже {count} минуты", many: "Уже {count} минут", other: "Уже {count} минуты" },
    "activity.forHours": { one: "Уже {count} час", few: "Уже {count} часа", many: "Уже {count} часов", other: "Уже {count} часа" },
    "activity.minutesLeft": { one: "Осталась {count} минута", few: "Осталось {count} минуты", many: "Осталось {count} минут", other: "Осталось {count} минуты" },
  },
  uk: {
    "presence.online": "У мережі",
    "presence.away": "Відійшов(-ла)",
    "presence.offline": "Поза мережею",
    "activity.activeNow": "Зараз активний(-а)",
    "activity.lastActiveJustNow": "Востаннє активний(-а) щойно",
    "activity.lastActiveMinutes": { one: "Востаннє активний(-а) {count} хвилину тому", few: "Востаннє активний(-а) {count} хвилини тому", many: "Востаннє активний(-а) {count} хвилин тому", other: "Востаннє активний(-а) {count} хвилини тому" },
    "activity.lastActiveHours": { one: "Востаннє активний(-а) {count} годину тому", few: "Востаннє активний(-а) {count} години тому", many: "Востаннє активний(-а) {count} годин тому", other: "Востаннє активний(-а) {count} години тому" },
    "activity.lastActiveDays": { one: "Востаннє активний(-а) {count} день тому", few: "Востаннє активний(-а) {count} дні тому", many: "Востаннє активний(-а) {count} днів тому", other: "Востаннє активний(-а) {count} дня тому" },
    "activity.lastActiveOn": "Востаннє активний(-а) {date}",
    "status.line": "Статус: {status}",
    "badge.listening": "Слухає",
    "badge.playing": "Грає",
    "music.listeningToBy": "Слухає «{track}» виконавця {artist}",
    "music.listeningTo": "Слухає «{track}»",
    "music.album": "Альбом: {album}",
    "music.player": "Через {player}",
    "music.progress": "{elapsed} з {total}",
    "music.startingSoon": "Скоро почнеться",
    "activity.playing": "Грає в {name}",
    "activity.startedJustNow": "Розпочато щойно",
    "activity.forMinutes": { one: "Уже {count} хвилину", few: "Уже {count} хвилини", many: "Уже {count} хвилин", other: "Уже {count} хвилини" },
    "activity.forHours": { one: "Уже {count} годину", few: "Уже {count} години", many: "Уже {count} годин", other: "Уже {count} години" },
    "activity.minutesLeft": { one: "Залишилась {count} хвилина", few: "Залишилось {count} хвилини", many: "Залишилось {count} хвилин", other: "Залишилось {count} хвилини" },
  },
  zh: {
    "presence.online": "在线",
    "presence.away": "离开",
    "presence.offline": "离线",
    "activity.activeNow": "当前活跃",
    "activity.lastActiveJustNow": "最后活跃：刚刚",
    "activity.lastActiveMinutes": { other: "最后活跃：{count} 分钟前" },
    "activity.lastActiveHours": { other: "最后活跃：{count} 小时前" },
    "activity.lastActiveDays": { other: "最后活跃：{count} 天前" },
    "activity.lastActiveOn": "最后活跃：{date}",
    "status.line": "状态：{status}",
    "badge.listening": "收听中",
    "badge.playing": "游戏中",
    "music.listeningToBy": "正在听 {artist} 的 {track}",
    "music.listeningTo": "正在听 {track}",
    "music.album": "专辑：{album}",
    "music.player": "通过 {player}",
    "music.progress": "{elapsed} / {total}",
    "music.startingSoon": "即将开始",
    "activity.playing": "正在玩 {name}",
    "activity.startedJustNow": "刚刚开始",
    "activity.forMinutes": { other: "已持续 {count} 分钟" },
    "activity.forHours": { other: "已持续 {count} 小时" },
    "activity.minutesLeft": { other: "剩余 {count} 分钟" },
  },
};

// Plain-JS copy of translator() in src/plugin-i18n/index.ts; keep in step.
function translator(catalogues, tag = globalThis.document?.documentElement.lang ?? "") {
  const base = tag.toLowerCase().split("-")[0];
  const language = Object.hasOwn(catalogues, base) ? base : "en";
  const plurals = new Intl.PluralRules(language === "aii" ? "en" : language);
  return (key, params = {}) => {
    const message = catalogues[language][key] ?? catalogues.en[key];
    const text =
      typeof message === "string"
        ? message
        : (message[plurals.select(Number(params.count))] ?? message.other ?? "");
    return text.replace(/\{(\w+)\}/g, (whole, name) =>
      name in params ? String(params[name]) : whole,
    );
  };
}
var t = translator(MESSAGES);
// Dates use the page language, except Suret, Portuguese and Chinese, which need a region tag.
var DATE_LOCALES = { aii: "syr", pt: "pt-BR", zh: "zh-CN" };
var dateLocaleTag = (globalThis.document?.documentElement.lang ?? "").toLowerCase().split("-")[0];
var DATE_LOCALE = dateLocaleTag === "en" || !Object.hasOwn(MESSAGES, dateLocaleTag) ? undefined : DATE_LOCALES[dateLocaleTag] ?? dateLocaleTag;

var MAX_SUBTITLE = 128;
var MINUTE = 6e4;
var HOUR = 60 * MINUTE;
var DAY = 24 * HOUR;
function presenceLabel(presence) {
  switch (presence) {
    case "online":
      return t("presence.online");
    case "unavailable":
      return t("presence.away");
    case "offline":
      return t("presence.offline");
  }
}
function isFiniteTimestamp(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}
function cleanStatusMessage(value) {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, MAX_SUBTITLE);
}
function lastActiveText(ms, now) {
  const diff = now - ms;
  if (diff < MINUTE) return t("activity.lastActiveJustNow");
  if (diff < HOUR) return t("activity.lastActiveMinutes", { count: Math.floor(diff / MINUTE) });
  if (diff < DAY) return t("activity.lastActiveHours", { count: Math.floor(diff / HOUR) });
  if (diff < 7 * DAY) return t("activity.lastActiveDays", { count: Math.floor(diff / DAY) });
  return t("activity.lastActiveOn", { date: new Date(ms).toLocaleDateString(DATE_LOCALE) });
}
// `active` says whether the person is active now; callers test that flag,
// not the display text.
function describeActivity(presence, now = Date.now()) {
  if (!presence) return null;
  if (presence.currentlyActive) return { active: true, text: t("activity.activeNow") };
  if (isFiniteTimestamp(presence.lastActiveAt)) {
    if (presence.lastActiveAt > now) return { active: true, text: t("activity.activeNow") };
    return { active: false, text: lastActiveText(presence.lastActiveAt, now) };
  }
  return null;
}
function isExpired(entry, now) {
  if (entry.kind === "activity" && typeof entry.until === "number") {
    return Number.isFinite(entry.until) && entry.until <= now;
  }
  if (entry.kind === "music" && entry.progress && Number.isFinite(entry.progress.until)) {
    return entry.progress.until <= now;
  }
  return false;
}
function pickPrimaryPresence(entries, now = Date.now()) {
  const current = entries.filter((entry) => !isExpired(entry, now));
  if (current.length === 0) return null;
  return current.find((entry) => entry.kind === "music") ?? current[0] ?? null;
}
function subtitleForRich(entry) {
  if (entry.kind === "music") {
    const track = entry.track.trim().slice(0, MAX_SUBTITLE);
    if (!track) return null;
    const artist = typeof entry.artist === "string" ? entry.artist.trim() : "";
    const line2 = artist ? `${track} \u2014 ${artist}` : track;
    return line2.slice(0, MAX_SUBTITLE) || null;
  }
  const name = entry.name.trim().slice(0, MAX_SUBTITLE);
  if (!name) return null;
  const extra = typeof entry.details === "string" && entry.details.trim() ? entry.details.trim() : typeof entry.state === "string" && entry.state.trim() ? entry.state.trim() : "";
  const line = extra ? `${name} \u2014 ${extra}` : name;
  return line.slice(0, MAX_SUBTITLE) || null;
}
function badgeForRich(entry) {
  if (entry.kind === "music") return t("badge.listening");
  if (entry.kind === "activity") return t("badge.playing");
  return null;
}
function formatClock(ms) {
  const total = Math.max(0, Math.floor(ms / 1e3));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}
function musicProgressLine(progress, now) {
  if (!progress) return null;
  const { since, until } = progress;
  if (!isFiniteTimestamp(since) || !Number.isFinite(until) || until <= since) {
    return null;
  }
  if (now >= until) return null;
  if (now >= since) {
    return t("music.progress", { elapsed: formatClock(now - since), total: formatClock(until - since) });
  }
  return t("music.startingSoon");
}
function activityTimeLine(entry, now) {
  if (typeof entry.since === "number" && isFiniteTimestamp(entry.since)) {
    if (entry.since <= now) {
      const diff = now - entry.since;
      if (diff < MINUTE) return t("activity.startedJustNow");
      if (diff < HOUR) {
        return t("activity.forMinutes", { count: Math.floor(diff / MINUTE) });
      }
      if (diff < DAY) {
        return t("activity.forHours", { count: Math.floor(diff / HOUR) });
      }
    }
  }
  if (typeof entry.until === "number" && Number.isFinite(entry.until)) {
    if (entry.until > now) {
      const diff = entry.until - now;
      if (diff < HOUR) {
        const count = Math.max(1, Math.ceil(diff / MINUTE));
        return t("activity.minutesLeft", { count });
      }
    }
  }
  return null;
}
function detailLinesForRich(entry, now = Date.now()) {
  if (entry.kind === "music") {
    const lines2 = [];
    const artist = typeof entry.artist === "string" ? entry.artist.trim() : "";
    const head = artist ? t("music.listeningToBy", { track: entry.track, artist }) : t("music.listeningTo", { track: entry.track });
    lines2.push(head);
    if (typeof entry.album === "string" && entry.album.trim()) {
      lines2.push(t("music.album", { album: entry.album.trim() }));
    }
    if (typeof entry.playerName === "string" && entry.playerName.trim()) {
      lines2.push(t("music.player", { player: entry.playerName.trim() }));
    }
    const progress = musicProgressLine(entry.progress, now);
    if (progress) lines2.push(progress);
    return lines2;
  }
  const lines = [t("activity.playing", { name: entry.name })];
  if (typeof entry.details === "string" && entry.details.trim()) {
    lines.push(entry.details.trim());
  }
  if (typeof entry.state === "string" && entry.state.trim() && entry.state.trim() !== entry.details?.trim()) {
    lines.push(entry.state.trim());
  }
  const time = activityTimeLine(entry, now);
  if (time) lines.push(time);
  return lines;
}
function decorationFor(presence, rich, now = Date.now()) {
  const primary = pickPrimaryPresence(rich, now);
  const activity = presence ? describeActivity(presence, now) : null;
  const label = presence ? presenceLabel(presence.presence) : t("presence.offline");
  if (primary) {
    const subtitle = subtitleForRich(primary);
    if (subtitle) {
      const tooltip = [
        detailLinesForRich(primary, now).join("\n"),
        presence?.statusMsg ? t("status.line", { status: cleanStatusMessage(presence.statusMsg) }) : null,
        `${label}${activity && !activity.active ? ` \u2014 ${activity.text}` : ""}`
      ].filter((line) => !!line).join("\n");
      return {
        badge: badgeForRich(primary) ?? void 0,
        subtitle,
        tooltip: tooltip || void 0
      };
    }
  }
  const status = presence ? cleanStatusMessage(presence.statusMsg) : "";
  if (status) {
    const tooltip = [
      status,
      `${label}${activity ? ` \u2014 ${activity.text}` : ""}`
    ].join("\n");
    return { subtitle: status, tooltip };
  }
  if (presence) {
    const tooltip = activity ? `${label} \u2014 ${activity.text}` : label;
    return { tooltip };
  }
  return null;
}

// src/member-presence/memberPresence.ts
var REFRESH_MS = 6e4;
function decorationOf(zam, userId) {
  let presence = null;
  try {
    presence = zam.matrix.getPresence(userId);
  } catch (error) {
    console.warn("[member-presence] could not read presence", error);
    presence = null;
  }
  let rich = [];
  try {
    rich = zam.presence.get(userId) ?? [];
  } catch (error) {
    console.warn("[member-presence] could not read rich presence", error);
    rich = [];
  }
  try {
    return decorationFor(presence, rich, Date.now());
  } catch (error) {
    console.warn("[member-presence] could not shape presence", error);
    return null;
  }
}
function installMemberPresence(zam) {
  let disposed = false;
  let timer = null;
  const disposables = [];
  disposables.push(
    zam.members.decorate((ctx) => decorationOf(zam, ctx.userId))
  );
  let pending = null;
  const doRefresh = () => {
    pending = null;
    if (disposed) return;
    try {
      zam.members.refresh();
    } catch (error) {
      console.warn("[member-presence] could not refresh", error);
    }
  };
  // Sync fires often; coalesce bursts into one re-render.
  const refresh = () => {
    if (disposed || pending !== null) return;
    pending = window.setTimeout(doRefresh, 500);
  };
  disposables.push(
    zam.events.on("sync", refresh),
    zam.events.on("room-enter", refresh),
    zam.events.on("room-update", refresh)
  );
  timer = window.setInterval(doRefresh, REFRESH_MS);
  doRefresh();
  return () => {
    disposed = true;
    if (pending !== null) {
      window.clearTimeout(pending);
      pending = null;
    }
    if (timer !== null) {
      window.clearInterval(timer);
      timer = null;
    }
    for (const disposable of disposables) disposable.dispose();
    disposables.length = 0;
  };
}

// src/member-presence/main.ts
var stopPresence = null;
function onload(zam) {
  stopPresence = installMemberPresence(zam);
}
function onunload() {
  stopPresence?.();
  stopPresence = null;
}
var plugin = { onload, onunload };
var main_default = plugin;
export {
  MESSAGES,
  main_default as default,
  onload,
  onunload
};
