import { translator } from "../../plugin-i18n/index";

export const MESSAGES = {
    en: {
        micDescription:
            "AI noise removal that runs on your device, clearer than DeepFilterNet3 but heavier: devices too slow for it use FastEnhancer instead. Downloads about 25 MB the first time (in the desktop and Android apps, another 25 to 45 MB for its native runtime).",
    },
    aii: {
        micDescription: "ܒܨܘܪܐ ܕܩܠ̈ܐ ܕܒܣܬܪ ܒ AI ܕܦܠܚ ܥܠ ܡܐܢܐ ܕܝܘܟ. ܨܦܝܐ ܝܬܝܪ ܡܢ DeepFilterNet3 ܐܝܢܐ ܝܩܘܪܐ ܝܬܝܪ: ܡܐܢ̈ܐ ܡܬܘܢ̈ܐ ܦܠܚܝ ܒ FastEnhancer ܒܕܘܟܬܐ. ܒܙܒܢܐ ܩܕܡܝܐ ܐܚܬ ܩܘܪܒܐ ܠ 25 MB (ܒܐܦ̈ܠܝܩܝܫܢܐ ܕܟܘܡܦܝܘܬܪ ܘ Android، ܬܘܒ 25 ܗܕܝܡܐ 45 MB).",
    },
    de: {
        micDescription:
            "KI-Rauschunterdrückung, die auf dem Gerät läuft; klarer als DeepFilterNet3, aber aufwendiger. Zu langsame Geräte nutzen stattdessen FastEnhancer. Beim ersten Mal werden etwa 25 MB geladen (in der Desktop- und Android-App zusätzlich 25 bis 45 MB für die native Laufzeitumgebung).",
    },
    es: {
        micDescription:
            "Eliminación de ruido con IA que se ejecuta en el dispositivo; más nítida que DeepFilterNet3, pero más pesada: los dispositivos demasiado lentos para ella usan FastEnhancer. Se descargan unos 25 MB la primera vez (en las aplicaciones de escritorio y Android, otros 25 a 45 MB para su entorno de ejecución nativo).",
    },
    fr: {
        micDescription:
            "Suppression du bruit par IA qui fonctionne sur l'appareil, plus nette que DeepFilterNet3 mais plus lourde : les appareils trop lents pour elle utilisent FastEnhancer à la place. Environ 25 Mo sont téléchargés la première fois (dans les applications de bureau et Android, 25 à 45 Mo supplémentaires pour son environnement d'exécution natif).",
    },
    ja: {
        micDescription:
            "端末上で動作するAIによるノイズ除去です。DeepFilterNet3より明瞭ですが、処理が重くなります。遅すぎる端末ではFastEnhancerを使います。初回に約25 MBをダウンロードします（デスクトップ版とAndroid版では、ネイティブ実行環境としてさらに25～45 MB）。",
    },
    pt: {
        micDescription:
            "Remoção de ruído por IA que roda no dispositivo; mais nítida que o DeepFilterNet3, mas mais pesada: dispositivos lentos demais para ela usam o FastEnhancer. Baixa cerca de 25 MB na primeira vez (nos aplicativos de desktop e Android, mais 25 a 45 MB para o runtime nativo).",
    },
    ru: {
        micDescription:
            "Шумоподавление на основе ИИ, работающее на устройстве: качественнее DeepFilterNet3, но требовательнее. На слишком слабых устройствах используется FastEnhancer. При первом запуске загружается около 25 МБ (в приложениях для компьютера и Android дополнительно от 25 до 45 МБ для нативной среды выполнения).",
    },
    uk: {
        micDescription:
            "Шумоподавлення на основі ШІ, що працює на пристрої: якісніше за DeepFilterNet3, але вимогливіше. На надто слабких пристроях натомість використовується FastEnhancer. Під час першого запуску завантажується близько 25 МБ (у застосунках для комп'ютера та Android ще від 25 до 45 МБ для нативного середовища виконання).",
    },
    zh: {
        micDescription:
            "在设备上运行的 AI 降噪，比 DeepFilterNet3 更清晰但更耗资源；设备太慢时改用 FastEnhancer。首次使用时下载约 25 MB（在桌面版和安卓版中，另需 25 到 45 MB 的原生运行时）。",
    },
};

export const t = translator(MESSAGES);
