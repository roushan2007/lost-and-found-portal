import test from "node:test";
import assert from "node:assert/strict";
import { initializeTheme, normalizeThemePreference, resolveTheme } from "../js/theme.mjs";

function makePage(storage, prefersDark = false) {
    const attributes = {};
    const listeners = {};
    const buttonAttributes = {};
    const icon = { textContent: "" };
    const button = {
        setAttribute(name, value) { buttonAttributes[name] = value; },
        addEventListener(name, callback) { listeners[name] = callback; }
    };
    const mediaListeners = [];
    const media = {
        matches: prefersDark,
        addEventListener(name, callback) { mediaListeners.push(callback); }
    };
    const document = {
        documentElement: { setAttribute(name, value) { attributes[name] = value; } },
        getElementById(id) { return id === "themeToggle" ? button : id === "themeIcon" ? icon : null; }
    };
    const controller = initializeTheme({ document, storage, matchMedia: () => media });
    return { attributes, buttonAttributes, icon, listeners, media, mediaListeners, controller };
}

test("light and dark preferences apply and persist across page initialization", () => {
    const values = new Map([["app_theme", "dark"]]);
    const storage = {
        getItem(key) { return values.get(key) ?? null; },
        setItem(key, value) { values.set(key, value); }
    };
    const firstPage = makePage(storage);
    assert.equal(firstPage.attributes["data-theme"], "dark");
    assert.equal(firstPage.controller.getPreference(), "dark");

    firstPage.listeners.click();
    assert.equal(values.get("app_theme"), "system");
    assert.equal(firstPage.attributes["data-theme"], "light");

    firstPage.listeners.click();
    assert.equal(values.get("app_theme"), "light");
    assert.equal(firstPage.attributes["data-theme"], "light");
    assert.equal(makePage(storage).attributes["data-theme"], "light");
});

test("system preference follows the operating system and updates when it changes", () => {
    const storage = {
        getItem() { return "system"; },
        setItem() {}
    };
    const page = makePage(storage, true);
    assert.equal(page.attributes["data-theme"], "dark");
    assert.match(page.buttonAttributes["aria-label"], /Theme: System/);

    page.media.matches = false;
    page.mediaListeners[0]();
    assert.equal(page.attributes["data-theme"], "light");

    page.listeners.click();
    assert.equal(page.controller.getPreference(), "light");
    page.media.matches = true;
    page.mediaListeners[0]();
    assert.equal(page.attributes["data-theme"], "light");
});

test("unsupported stored preferences safely fall back to light", () => {
    assert.equal(normalizeThemePreference("sepia"), "light");
    assert.equal(resolveTheme("system", true), "dark");
    assert.equal(resolveTheme("system", false), "light");
});
