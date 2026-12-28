# Releasing Style Deck

Every push to `main` that has a new version is a release. There is no build script to run.

## The one workflow

1. Make your changes to the plugin files (`sd-panel.js`, `sd-settings.js`, `api.php`, …).
2. In `style.deck.plg`, **change the version** and **add release notes** at the top of `<CHANGES>`:
   ```xml
   <!ENTITY version "2027.01.05">
   ```
   ```xml
   <CHANGES>
   ###2027.01.05
   - What changed, in plain language.
   ```
3. Commit and push (GitHub Desktop is fine).

Within about a minute, the **release** workflow on GitHub (the *Actions* tab):

- writes every file's MD5 (which Community Applications requires) and SHA256 (Unraid checks both) into the `.plg`
- commits that `.plg` back to `main` (a commit by *github-actions[bot]*)
- tags the version, because the `.plg` downloads every file from the version tag
- creates the GitHub release with your notes

On the server: **Plugins → Check for Updates → Update**.

> **After each release, pull once** (GitHub Desktop: *Fetch origin*, then *Pull origin*). The bot's commit changes `style.deck.plg`, and your next push is refused until you have it.

## Pushes that are not releases

Changing only the README, screenshots, branding or the CA template, without changing the version, releases nothing. The workflow sees the plugin's files are the same as the released version and stops there (green ✓).

## Versioning

The version is a date string, and Unraid compares it as text to decide whether there is a newer one:

- Use `YYYY.MM.DD`, for example `2027.01.05`.
- **A second release on the same day needs a suffix**, `2027.01.05a`, `2027.01.05b`…, or Unraid won't offer it as an update.
- A released version is never changed. To ship changed plugin files, change the version.

## When the workflow refuses

The run fails (red ✗ in *Actions*) and nothing is released when:

- **plugin files changed but the version didn't.** The message names the files. Change the version and add release notes. (Without this check the changed files would go out under the old version number, and nobody who already has it would be offered them.)
- **the version has no release notes.** Add a `###<version>` line at the top of `<CHANGES>`.
- **the newest release notes are for a different version** than the version line. Usually you added `###2027.01.05` notes but forgot to change `<!ENTITY version …>`.
- **the `.plg` is not valid XML.** Usually an `&` or `<` typed in the release notes: write `&amp;` and `&lt;`, or avoid them.
- **a file the `.plg` downloads is missing** from the repo.

Fix it and push again.

## Adding a new plugin file

Add a line for it in `style.deck.plg` next to the others, with any 32-character MD5 (the workflow writes the real MD5 and SHA256):

```xml
<FILE Name="&cache;/new-file.js"><URL>&src;/new-file.js</URL><MD5>00000000000000000000000000000000</MD5></FILE>
```

The install script copies everything from the version's cache folder into the plugin folder, so nothing else needs changing.

## What a release touches and keeps

- Installing or updating lays down a clean copy of the plugin folder from the flash drive cache, `/boot/config/plugins/style.deck/<version>/`. Older cached versions are removed.
- **Your CSS, backups and settings are kept:** `style.css`, `style-black.css`, `backups/` and `style.deck.cfg` sit directly in `/boot/config/plugins/style.deck/`, outside the version folders.
- Removing the plugin deletes the plugin folder and the cached versions, and keeps your files.

## Trying a change on Tower before releasing

Copy the changed files straight into the running plugin folder (RAM only, gone at the next reboot or update), then reload the page with Ctrl+F5:

```bash
cp sd-panel.js sd-settings.js sd-core.js api.php /usr/local/emhttp/plugins/style.deck/
cp include/*.php /usr/local/emhttp/plugins/style.deck/include/
```

## Hashes by hand (normally not needed)

`php tools/update-md5.php` refreshes the MD5s and SHA256s from the files in the folder, the same way the workflow does. The hashes must be of the committed files (Unix line endings), not a Windows working copy with CRLF line endings.

## Community Applications

- **Install by URL:** Plugins → Install Plugin → `https://raw.githubusercontent.com/hernandito/Style.Deck/main/style.deck.plg`
- **CA listing:** `style.deck.xml` in `hernandito/docker-templates`. It doesn't change with releases.
- **Support thread:** https://forums.unraid.net/topic/201753-plugin-style-deck-%F0%9F%8E%A8-style-the-unraid-web-interface-by-pointing-at-it/
