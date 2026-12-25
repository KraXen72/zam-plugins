/** The plugin's settings. build.mjs also writes SETTINGS to the manifest, which
 *  is where Zam reads the fields of the settings page from. */
import type { SettingsSchema } from "../../../zam-api/plugins/settingsSchema";
import type { ZamPluginApi } from "../../../zam-api/plugins/types";
import type { CompressSettings } from "./plan";

const DEFAULTS: CompressSettings = {
    enabled: true,
    minMegabytes: 10,
    quality: "balanced",
    uploadMbps: 20,
};

export const SETTINGS: SettingsSchema = [
    {
        key: "enabled",
        type: "toggle",
        label: "Compress videos before uploading",
        default: DEFAULTS.enabled,
    },
    {
        key: "minMegabytes",
        type: "number",
        label: "Only videos larger than (MB)",
        default: DEFAULTS.minMegabytes,
        min: 0,
    },
    {
        key: "quality",
        type: "select",
        label: "Quality",
        default: DEFAULTS.quality,
        options: [
            { value: "small", label: "Smallest file" },
            { value: "balanced", label: "Balanced" },
            { value: "sharp", label: "Sharpest" },
        ],
    },
    {
        key: "uploadMbps",
        type: "number",
        label: "Your upload speed (Mbit/s)",
        description:
            "If compressing would take longer than uploading the original at this speed, the original is sent. 0 always compresses.",
        default: DEFAULTS.uploadMbps,
        min: 0,
    },
];

export function readSettings(zam: ZamPluginApi): CompressSettings {
    const { get } = zam.settings;
    return {
        enabled: get("enabled", DEFAULTS.enabled),
        minMegabytes: get("minMegabytes", DEFAULTS.minMegabytes),
        quality: get("quality", DEFAULTS.quality),
        uploadMbps: get("uploadMbps", DEFAULTS.uploadMbps),
    };
}
