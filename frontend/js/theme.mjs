const STORAGE_KEY = "app_theme";
const THEME_MODES = new Set(["light", "dark", "system"]);
const NEXT_THEME = { light: "dark", dark: "system", system: "light" };
const THEME_ICONS = { light: "🌙", dark: "☀️", system: "🖥️" };

export function normalizeThemePreference(value) {
    return THEME_MODES.has(value) ? value : "light";
}

export function resolveTheme(preference, prefersDark) {
    const normalized = normalizeThemePreference(preference);
    return normalized === "system" ? (prefersDark ? "dark" : "light") : normalized;
}

function updateThemeControl(document, preference) {
    const button = document.getElementById("themeToggle");
    const icon = document.getElementById("themeIcon");
    if (!button) return;

    const next = NEXT_THEME[preference];
    const label = `Theme: ${preference[0].toUpperCase()}${preference.slice(1)} (click for ${next})`;
    button.setAttribute("aria-label", label);
    button.setAttribute("title", label);
    if (icon) icon.textContent = THEME_ICONS[preference];
}

export function initializeTheme({
    document = globalThis.document,
    storage = globalThis.localStorage,
    matchMedia = globalThis.window?.matchMedia?.bind(globalThis.window)
} = {}) {
    let preference = normalizeThemePreference(storage?.getItem(STORAGE_KEY));
    const media = matchMedia?.("(prefers-color-scheme: dark)");

    const applyPreference = () => {
        document.documentElement.setAttribute("data-theme", resolveTheme(preference, Boolean(media?.matches)));
        updateThemeControl(document, preference);
    };

    applyPreference();

    const button = document.getElementById("themeToggle");
    button?.addEventListener("click", () => {
        preference = NEXT_THEME[preference];
        storage?.setItem(STORAGE_KEY, preference);
        applyPreference();
    });

    const handleSystemChange = () => {
        if (preference === "system") applyPreference();
    };
    if (media?.addEventListener) media.addEventListener("change", handleSystemChange);
    else media?.addListener?.(handleSystemChange);

    return { getPreference: () => preference };
}
