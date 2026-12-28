<?php
/*
 * Style Deck - server endpoint for the side panel and Settings › Style Deck.
 *   GET  action=load                    your CSS, settings, backups, and what Custom WebUI CSS is doing
 *   GET  action=backup&file=<name>      one backup, as text
 *   GET  action=export[&which=black]    your CSS as a download
 *   POST action=save                    save (keeps a backup first; refuses if the file changed since you loaded it)
 *   POST action=import                  copy Custom WebUI CSS's file into Style Deck (theirs is never changed)
 *   POST action=customcss  on=0|1       switch Custom WebUI CSS's own "Enable" setting off / on
 *   POST action=cfg  key=..&val=..      change a Style Deck setting
 *   POST action=handback                copy your CSS into Custom WebUI CSS's file, switch it on, switch Style Deck off
 * unRAID checks csrf_token on every POST to the webGUI, so the POST actions are CSRF-protected.
 */
require_once __DIR__ . '/include/sd.php';
header('Cache-Control: no-store');

function out($a, $code = 200){ http_response_code($code); header('Content-Type: application/json; charset=utf-8'); echo json_encode($a, JSON_UNESCAPED_SLASHES); exit; }
function load_doc(){
    $css = sd_read(SD_CSS); $cc = cc_status();
    $doc = [
        'exists'   => $css !== null,
        'css'      => $css ?? '',
        'mtime'    => $css === null ? 0 : filemtime(SD_CSS),
        'hash'     => $css === null ? '' : md5($css), // what a save compares, to notice a save made elsewhere
        'black'    => sd_read(SD_BLACK) ?? '',
        'blackHash' => is_file(SD_BLACK) ? md5_file(SD_BLACK) : '',
        'cfg'      => sd_cfg(),
        'customcss'=> $cc,
        'backups'  => sd_backup_index(),
        'paths'    => ['css' => SD_CSS, 'black' => SD_BLACK, 'backups' => SD_BACKUPS],
    ];
    // first run: send Custom WebUI CSS's file so the import step can show how it will be sorted
    if ($css === null && $cc['hasFile']) $doc['customText'] = sd_read(CC_CSS);
    return $doc;
}

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$action = $method === 'POST' ? ($_POST['action'] ?? '') : ($_GET['action'] ?? 'load');

if ($method !== 'POST') {
    if ($action === 'load') out(load_doc());
    if ($action === 'backup') {
        $f = (string)($_GET['file'] ?? '');
        if (!sd_backup_name_ok($f) || !is_file(SD_BACKUPS . "/$f")) out(['error' => 'No such backup.'], 404);
        header('Content-Type: text/plain; charset=utf-8'); readfile(SD_BACKUPS . "/$f"); exit;
    }
    if ($action === 'export') {
        $black = ($_GET['which'] ?? '') === 'black';
        $f = $black ? SD_BLACK : SD_CSS;
        if (!is_file($f)) out(['error' => 'Nothing saved yet.'], 404);
        header('Content-Type: text/css; charset=utf-8');
        header('Content-Disposition: attachment; filename="' . ($black ? 'style-black.css' : 'style.css') . '"');
        readfile($f); exit;
    }
    out(['error' => 'Unknown request.'], 400);
}

@mkdir(SD_CONF, 0755, true);

switch ($action) {
case 'save':
    $black = ($_POST['which'] ?? '') === 'black';
    $file = $black ? SD_BLACK : SD_CSS;
    $text = (string)($_POST['text'] ?? '');
    if (strlen($text) > 2 * 1024 * 1024) out(['error' => 'That file is too big (over 2 MB).'], 400);
    // "base" is the fingerprint (md5) of the file as this page loaded it; the file's time only counts whole seconds
    $base = (string)($_POST['base'] ?? '');
    $now = is_file($file) ? md5_file($file) : '';
    // someone else saved since this page loaded the file: send theirs back instead of overwriting it
    if (($_POST['force'] ?? '') !== '1' && $now !== '' && $base !== $now) out(['conflict' => true, 'css' => sd_read($file), 'mtime' => filemtime($file), 'hash' => $now], 409);
    $backup = $black ? sd_backup('Black theme: ' . ((string)($_POST['note'] ?? '') ?: 'saved'), 'black') : sd_backup((string)($_POST['note'] ?? ''));
    if (!sd_write($file, $text)) out(['error' => 'Could not write ' . $file . '. Is the flash drive full or read-only?'], 500);
    clearstatcache();
    sd_publish();
    out(['ok' => true, 'mtime' => filemtime($file), 'hash' => md5_file($file), 'backup' => $backup, 'backups' => sd_backup_index()]);

case 'import':
    $cc = sd_read(CC_CSS);
    if ($cc === null) out(['error' => 'Custom WebUI CSS has no style.css to import.'], 404);
    if (is_file(SD_CSS) && ($_POST['force'] ?? '') !== '1') out(['error' => 'Style Deck already has a style.css. Import again from Settings to replace it.'], 409);
    sd_backup('Before importing from Custom WebUI CSS');
    if (!sd_write(SD_CSS, $cc)) out(['error' => 'Could not write ' . SD_CSS . '.'], 500);
    $bl = sd_read(CC_BLACK);
    if ($bl !== null && !is_file(SD_BLACK)) sd_write(SD_BLACK, $bl);
    clearstatcache();
    sd_backup('Imported from Custom WebUI CSS');
    sd_publish();
    out(['ok' => true] + load_doc());

case 'start-empty':
    if (is_file(SD_CSS)) out(['error' => 'Style Deck already has a style.css.'], 409);
    sd_write(SD_CSS, "/* Style Deck: your CSS. Pick a part on any page with the paint-brush icon to start. */\n");
    sd_publish();
    out(['ok' => true] + load_doc());

case 'customcss':
    if (!cc_set_enabled(($_POST['on'] ?? '') === '1')) out(['error' => 'Custom WebUI CSS is not installed.'], 404);
    if (($_POST['on'] ?? '') === '1') sd_cfg_set('BOTH_OK', 'no');
    out(['ok' => true, 'customcss' => cc_status()]);

case 'cfg':
    if (!sd_cfg_set((string)($_POST['key'] ?? ''), (string)($_POST['val'] ?? ''))) out(['error' => 'Unknown setting.'], 400);
    out(['ok' => true, 'cfg' => sd_cfg()]);

case 'handback':
    $css = sd_read(SD_CSS);
    if ($css === null) out(['error' => 'Nothing to hand back yet.'], 404);
    if (!is_dir(CC_CONF)) out(['error' => 'Custom WebUI CSS is not installed.'], 404);
    // keep a copy of Custom WebUI CSS's file before replacing it
    if (is_file(CC_CSS)) { @mkdir(SD_BACKUPS, 0755, true); @copy(CC_CSS, SD_BACKUPS . '/customcss-before-handback-' . date('Ymd-His') . '.css'); }
    // rules that go inside sealed boxes can't work there: leave them out (they stay in Style Deck's file)
    $out = $css; $skipped = 0;
    foreach (array_reverse(sd_parse($css)) as $r) {
        $block = substr($css, $r['start'], $r['end'] - $r['start']);
        if (preg_match('#/\*\s*inside\s+.+?\*/#', $block)) { $out = substr($out, 0, $r['start']) . substr($out, $r['end']); $skipped++; }
    }
    if (!sd_write(CC_CSS, $out)) out(['error' => 'Could not write ' . CC_CSS . '.'], 500);
    @mkdir(CC_RAM, 0755, true);
    @copy(CC_CSS, CC_RAM . '/style.css');
    $bl = sd_read(SD_BLACK);
    if ($bl !== null) { sd_write(CC_BLACK, $bl); @copy(CC_BLACK, CC_RAM . '/style-black.css'); }
    cc_set_enabled(true);
    sd_cfg_set('ENABLED', 'no');
    out(['ok' => true, 'skipped' => $skipped] + load_doc());
}
out(['error' => 'Unknown request.'], 400);
