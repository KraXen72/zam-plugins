/**
 * Zam plugin: DPDFNet noise suppression for your own microphone. Registers
 * a mic filter (zam.audio); see backend.ts for how it runs.
 */
import type { PluginModule } from "../../../zam-api/plugins/types";
import { createDpdfnet } from "./backend";
import { t } from "./strings";

let dispose: (() => void) | null = null;

const plugin: PluginModule = {
    onload(zam) {
        const d = createDpdfnet(zam);
        dispose = d.dispose;
        zam.audio.registerMicFilter({
            id: "dpdfnet",
            label: "DPDFNet",
            description: t("micDescription"),
            available: d.available,
            prepare: d.prepare,
            prefetch: d.prefetch,
            create: d.create,
        });
    },
    onunload() {
        dispose?.();
        dispose = null;
    },
};

export default plugin;
