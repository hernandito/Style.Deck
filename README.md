<p align="center">
  <img src="branding/full-logo.png" alt="Style Deck" width="440">
</p>

<p align="center">
  <b>Style the Unraid web interface by pointing at it.</b><br>
  Click the paint-brush icon in the header on any page, pick a part, and change its colours, borders, spacing, shadow or text: the page updates as you go. Style Deck keeps your CSS sorted, backed up and easy to switch&nbsp;on&nbsp;and&nbsp;off.
</p>

<p align="center">
  <img alt="Unraid 6.12+" src="https://img.shields.io/badge/Unraid-6.12%2B-f15a2c">
  <img alt="Imports Custom WebUI CSS" src="https://img.shields.io/badge/imports-Custom%20WebUI%20CSS-d45e0b">
  <img alt="Changes no Unraid files" src="https://img.shields.io/badge/Unraid%20files%20changed-none-2ea043">
  <img alt="Every save backed up" src="https://img.shields.io/badge/backups-every%20save-555">
  <img alt="License MIT" src="https://img.shields.io/badge/license-MIT-blue">
</p>

<p align="center">
  <a href="https://www.buymeacoffee.com/hernandito" target="_blank"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy Me a Coffee" width="122" height="34"></a>
</p>

---

<p align="center">
  <img src="screenshots/panel.png" alt="The Style Deck side panel: a part picked on the page, with Quick style and the rules that change it" width="900">
</p>

## What it does

**On any page (the side panel)**

Open the panel with the paint-brush icon in Unraid's top bar (it can be hidden in Settings; Settings › Style Deck can open the panel too).

<p align="center">
  <img src="screenshots/menu.png" alt="The Style Deck paint-brush icon in Unraid's top bar" width="382">
</p>

- **Pick a part** of the page and see every rule of yours that changes it, with line numbers.
- **Quick style**: background, text and border colours (with transparency), corners, borders per side, padding and margin per side, shadow, opacity, text size, weight, bold / italic / underline / strike-through, alignment and letter case. Normal or **when hovered**.
- **Edit the CSS** directly, with suggestions as you type, a colour picker on every colour, and a warning when a line isn't valid or is beaten by another rule (**Make it win** adds `!important`).
- **Before / After**: see the page with and without your CSS.
- **Variables**: see the CSS variables a part uses and change them everywhere, or give one part its own value.
- **Sealed boxes**: some plugin pages are drawn in a shadow DOM that page CSS can't reach. Style Deck can put rules inside them.
- The panel can sit on the **right, left or bottom** of the screen.
- Changes are a **draft** until you press **Save**.

<p align="center">
  <img src="screenshots/bottom-panel.png" alt="The panel docked at the bottom of the screen, with Quick style in columns" width="900">
</p>

**Settings › Style Deck**
- **Sections**: your rules sorted into groups (per page or plugin, and Unraid-wide), each with an on/off switch. Name your own groups with a `/* @section My things */` line.
- **Whole file**: the complete CSS in one editor, plus extra CSS for the black theme only.
- **Backups**: a dated copy before every save, of both your CSS and the black-theme CSS. All are kept (nothing is deleted), with View and Restore.
- **Tidy up**: finds the same selector written more than once, lines that are overridden, broken or stray, and empty rules, and fixes them **without changing how your pages look**. It runs when you import from Custom WebUI CSS (the untidied copy is kept in Backups) and any time from the Settings tab, as a draft you check before saving.
- **Settings**: switch Style Deck on or off, the header icon, where the panel opens, export, and safe mode.

<p align="center">
  <img src="screenshots/sections.png" alt="Settings › Style Deck: your rules sorted into groups, each with an on/off switch" width="900">
</p>

<p align="center">
  <img src="screenshots/backups.png" alt="The Backups tab: a dated copy before every save, with View and Restore" width="900">
</p>

**Safe mode**: add `?safe` to any page's address (for example `/Docker?safe`) to see it without your CSS.

## Coming from Custom WebUI CSS

The first time you open Settings › Style Deck, it finds your Custom WebUI CSS file and offers to import it. Your original file is copied, never changed.

<p align="center">
  <img src="screenshots/import.png" alt="First run: Style Deck found your Custom WebUI CSS file and shows how it will be sorted before importing" width="900">
</p>

If both plugins are switched on, both add CSS to every page. Style Deck tells you, and can switch Custom WebUI CSS off for you (it stays installed with its file; you can switch it back on in its own settings). **Hand back** does the reverse: it copies your CSS into Custom WebUI CSS's file and switches it on.

## Where your files are

| Path | What it is |
| --- | --- |
| `/boot/config/plugins/style.deck/style.css` | Your CSS |
| `/boot/config/plugins/style.deck/style-black.css` | Extra CSS for the black theme only |
| `/boot/config/plugins/style.deck/backups/` | A copy before every save |
| `/boot/config/plugins/style.deck/style.deck.cfg` | Settings |

They are on the flash drive, so they are part of Unraid's flash backup, and they are **kept when the plugin is removed**.

## Install

Plugins › Install Plugin, and paste:

```
https://raw.githubusercontent.com/hernandito/Style.Deck/main/style.deck.plg
```

## Support

Questions, ideas and bug reports: the [Style Deck thread on the unRAID forum](https://forums.unraid.net/topic/201753-plugin-style-deck-%F0%9F%8E%A8-style-the-unraid-web-interface-by-pointing-at-it/).

## For developers

| Path | What it is |
| --- | --- |
| `style.deck.plg` | The plugin installer |
| `StyleDeck.page` | Runs on every page: loads your CSS and the header icon |
| `sd-core.js` | Safe mode, rules inside sealed boxes, loads the panel when opened |
| `sd-panel.js` | The side panel |
| `StyleDeckSettings.page`, `sd-settings.js` | Settings › Style Deck |
| `api.php`, `include/` | Saving, backups, import and hand back |
| `tools/update-md5.php` | Refreshes the file checksums in the `.plg` |

**Releasing:** change `<!ENTITY version>` in `style.deck.plg`, add a `###<version>` entry at the top of `<CHANGES>`, commit and push. The `release` GitHub Action writes the MD5s and SHA256s, tags the version and creates the GitHub release (pull once afterwards). A released version is never changed: if plugin files change without a new version, the workflow stops and says so. Details in [RELEASING.md](RELEASING.md).
