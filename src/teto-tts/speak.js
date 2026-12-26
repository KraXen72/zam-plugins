import { tetoText } from "./strings.js";
// What a message says and with which bank, as the "Speak" action finds it.
const exFind = (api, room, id) => {
  const text = VE(api.matrix.getEvent(room, id)), settings = r0(api);
  const language = text && XH(text, { tempo: settings.tempo }).language, choice = text && mA(settings, language);
  return choice ? { text, language, choice, tempo: settings.tempo } : null;
};
const EX_ACTION = {
  id: "save-as-ustx", icon: "M12 3v12 M7 10l5 5 5-5 M5 21h14",
  when: ({ msgtype }) => msgtype === "m.text" || msgtype === "m.emote",
};
function exRegister(api) {
  api.messages.addAction({ ...EX_ACTION, label: tetoText("saveUstx"), onSelect: async ({ roomId, eventId }) => {
    const found = exFind(api, roomId, eventId);
    if (found) await exMessage(api, found);
    else api.ui.notify({ title: "Teto TTS", body: tetoText("noText") });
  } });
}

// Hooked into the "Speak with Teto" action. True: handled. Null: this bank's
// aliases are of no style the planners know, so the old planner takes over.
async function tsTry(api, eventId, text, choice, language, settings) {
  let playback = null;
  const mine = { eventId, playback: { stop() {} }, stream: null };
  nA = mine;
  const release = () => { if (nA === mine) nA = null; };
  try {
    const natural = language === "en" && !!api.settings.get("naturalProsody", true);
    if (natural) prStart(api); // loads beside the voicebank
    const bank = await IE(api, choice);
    if (nA !== mine) return true;
    const plan = pbPlan(bank, language, text, settings.tempo, natural);
    if (!plan || !(plan.sentences ?? plan.notes).length) { release(); return null; }
    soNow?.pause();
    playback = qA();
    const speech = pbSpeak(api, bank, plan, playback);
    mine.playback = playback;
    mine.stream = speech;
    await speech.ready;
    if (nA !== mine) return true;
    if (plan.skipped.length) {
      const words = plan.skipped.slice(0, 6).join(", ");
      const body = plan.skipped.length > 6 ? tetoText("spokenWithoutMore", { words, count: plan.skipped.length - 6 }) : tetoText("spokenWithout", { words });
      api.ui.notify({ title: "Teto TTS", body });
    }
    playback.ended.then(release);
    speech.done.catch((e) => console.warn("[teto-tts]", e)).then(() => playback.finish());
    return true;
  } catch (e) {
    if (nA !== mine) return true;
    if (e instanceof TfCancelled) { release(); return true; }
    console.warn("[teto-tts] falling back to the old planner:", e);
    mine.stream?.cancel();
    playback?.stop();
    release();
    return null;
  }
}
