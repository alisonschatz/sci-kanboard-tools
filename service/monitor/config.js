import { DEFAULTS, SETTINGS_KEY, normalizeSettings } from "../../shared/settings.js";

export { DEFAULTS, SETTINGS_KEY, normalizeSettings };

export const KANBOARD_URL = "https://kanboard.sci.com.br";

export async function getSettings() {
  const { [SETTINGS_KEY]: saved } = await chrome.storage.sync.get(SETTINGS_KEY);
  return normalizeSettings(saved);
}
