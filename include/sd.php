<?php
/*
 * Style Deck - shared server code.
 *
 * Where things live:
 *   /boot/config/plugins/style.deck/            your files (kept when the plugin is removed)
 *       style.css           your CSS (every page)
 *       style-black.css     extra CSS for the black theme only (optional)
 *       style.deck.cfg      settings
 *       backups/            a dated copy made before every save, of style.css and of style-black.css (all are kept)
 *   /usr/local/emhttp/plugins/style.deck/live/  what the pages load (rebuilt from the flash at install, boot and save)
 *       style.css, black.css, inside.json (rules that go inside sealed boxes)
 *
 * For tests, SD_TEST_DIR moves both places into one test folder, so nothing real is touched.
 */

$sd_test = getenv('SD_TEST_DIR');
define('SD_CONF', $sd_test ? "$sd_test/conf" : '/boot/config/plugins/style.deck');
define('SD_LIVE', $sd_test ? "$sd_test/live" : '/usr/local/emhttp/plugins/style.deck/live');
define('SD_CSS', SD_CONF . '/style.css');
define('SD_BLACK', SD_CONF . '/style-black.css');
define('SD_CFG', SD_CONF . '/style.deck.cfg');
define('SD_BACKUPS', SD_CONF . '/backups');

// Custom WebUI CSS (the plugin Style Deck imports from and can hand back to)
define('CC_CONF', $sd_test ? "$sd_test/customcss" : '/boot/config/plugins/custom.css');
define('CC_RAM', $sd_test ? "$sd_test/customcss-ram" : '/usr/local/emhttp/plugins/custom.css');
define('CC_CSS', CC_CONF . '/style.css');
define('CC_BLACK', CC_CONF . '/style-black.css');
define('CC_CFG', CC_CONF . '/custom.css.cfg');
define('CC_PLG', $sd_test ? "$sd_test/plugins/custom.css.plg" : '/boot/config/plugins/custom.css.plg');

/* ---------- settings ---------- */
function sd_cfg_defaults(){ return ['ENABLED' => 'yes', 'ICON' => 'yes', 'SIDE' => '', 'BOTH_OK' => 'no']; }
function sd_cfg(){
    $c = is_file(SD_CFG) ? (@parse_ini_file(SD_CFG) ?: []) : [];
    return array_merge(sd_cfg_defaults(), array_intersect_key($c, sd_cfg_defaults()));
}
function sd_cfg_set($key, $val){
    $allowed = ['ENABLED' => ['yes', 'no'], 'ICON' => ['yes', 'no'], 'SIDE' => ['', 'left', 'bottom'], 'BOTH_OK' => ['yes', 'no']];
    if (!isset($allowed[$key]) || !in_array($val, $allowed[$key], true)) return false;
    $c = sd_cfg(); $c[$key] = $val;
    $out = '';
    foreach ($c as $k => $v) $out .= $k . '="' . $v . "\"\n";
    @mkdir(SD_CONF, 0755, true);
    return sd_write(SD_CFG, $out);
}

/* ---------- files ---------- */
function sd_write($file, $text){
    // write to a temporary file first, then move it into place, so a half-written file can never be left behind
    $tmp = $file . '.tmp';
    if (@file_put_contents($tmp, $text) === false) return false;
    return @rename($tmp, $file);
}
function sd_read($file){ return is_file($file) ? (string)file_get_contents($file) : null; }

/* ---------- a small CSS reader: finds each rule and the rules marked to go inside a sealed box ---------- */
function sd_parse($t){
    $out = []; $n = strlen($t);
    $skipCom = function ($k) use ($t, $n) { $e = strpos($t, '*/', $k + 2); return $e === false ? $n : $e + 2; };
    $skipStr = function ($k) use ($t, $n) { $q = $t[$k]; $k++; while ($k < $n && $t[$k] !== $q) { if ($t[$k] === '\\') $k++; $k++; } return $k + 1; };
    $close = function ($j, $to) use ($t, $skipCom, $skipStr) {
        $d = 0;
        for ($k = $j; $k < $to; $k++) {
            $c = $t[$k];
            if ($c === '/' && ($t[$k + 1] ?? '') === '*') { $k = $skipCom($k) - 1; continue; }
            if ($c === '"' || $c === "'") { $k = $skipStr($k) - 1; continue; }
            if ($c === '{') $d++; elseif ($c === '}' && --$d === 0) return $k;
        }
        return $to - 1;
    };
    $scan = function ($from, $to, $media) use (&$scan, &$out, $t, $skipCom, $skipStr, $close) {
        $i = $from;
        while ($i < $to) {
            $c = $t[$i];
            if (ctype_space($c)) { $i++; continue; }
            if ($c === '/' && ($t[$i + 1] ?? '') === '*') { $i = $skipCom($i); continue; }
            $start = $i; $j = $i;
            while ($j < $to && $t[$j] !== '{' && $t[$j] !== ';' && $t[$j] !== '}') {
                if ($t[$j] === '/' && ($t[$j + 1] ?? '') === '*') { $j = $skipCom($j); continue; }
                if ($t[$j] === '"' || $t[$j] === "'") { $j = $skipStr($j); continue; }
                $j++;
            }
            if ($j >= $to) break;
            if ($t[$j] !== '{') { $i = $j + 1; continue; }
            $e = $close($j, $to); $pre = trim(substr($t, $start, $j - $start));
            if (stripos($pre, '@media') === 0) $scan($j + 1, $e, trim(substr($pre, 6)));
            elseif (($pre[0] ?? '') !== '@') $out[] = ['sel' => $pre, 'start' => $start, 'end' => $e + 1, 'media' => $media];
            $i = $e + 1;
        }
    };
    $scan(0, $n, null);
    return $out;
}

/* Rules containing "/* inside #host * /" are for a sealed box (a shadow root): the page script puts them inside it. */
function sd_inside_rules($t){
    $map = [];
    foreach (sd_parse($t) as $r) {
        if ($r['media'] === 'not all') continue; // switched off
        $block = substr($t, $r['start'], $r['end'] - $r['start']);
        if (preg_match('#/\*\s*inside\s+(.+?)\s*\*/#', $block, $m)) {
            if ($r['media']) $block = '@media ' . $r['media'] . " {\n" . $block . "\n}";
            $map[$m[1]] = ($map[$m[1]] ?? '') . $block . "\n";
        }
    }
    return $map;
}

/* ---------- what the pages load ---------- */
function sd_publish(){
    @mkdir(SD_LIVE, 0755, true);
    $css = sd_read(SD_CSS) ?? '';
    sd_write(SD_LIVE . '/style.css', $css);
    sd_write(SD_LIVE . '/black.css', sd_read(SD_BLACK) ?? '');
    $inside = sd_inside_rules($css);
    sd_write(SD_LIVE . '/inside.json', $inside ? json_encode($inside, JSON_UNESCAPED_SLASHES) : '');
    return true;
}

/* ---------- backups ---------- */
// a copy of the file as it is now, before it is replaced; $which = 'main' (style.css) or 'black' (style-black.css).
// Nothing is ever deleted: every backup is kept.
function sd_backup($note, $which = 'main'){
    $black = $which === 'black';
    $src = $black ? SD_BLACK : SD_CSS;
    if (!is_file($src)) return null;
    @mkdir(SD_BACKUPS, 0755, true);
    $pre = $black ? 'style-black-' : 'style-';
    $name = $pre . date('Ymd-His') . '.css';
    if (is_file(SD_BACKUPS . "/$name")) $name = $pre . date('Ymd-His') . '-' . substr(md5(microtime()), 0, 4) . '.css';
    if (!@copy($src, SD_BACKUPS . "/$name")) return null;
    $idx = sd_backup_index();
    $entry = ['file' => $name, 'at' => time(), 'rules' => count(sd_parse(sd_read($src))), 'note' => mb_substr((string)$note, 0, 160)];
    if ($black) $entry['which'] = 'black';
    array_unshift($idx, $entry);
    sd_write(SD_BACKUPS . '/index.json', json_encode($idx, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES));
    return $name;
}
function sd_backup_index(){
    $j = sd_read(SD_BACKUPS . '/index.json');
    $idx = $j ? (json_decode($j, true) ?: []) : [];
    return array_values(array_filter($idx, function ($b) { return isset($b['file']) && sd_backup_name_ok($b['file']) && is_file(SD_BACKUPS . '/' . $b['file']); }));
}
function sd_backup_name_ok($f){ return (bool)preg_match('/^style-(black-)?\d{8}-\d{6}(-[0-9a-f]{4})?\.css$|^customcss-before-handback-\d{8}-\d{6}\.css$/', $f); }

/* ---------- Custom WebUI CSS ---------- */
function cc_status(){
    $installed = is_file(CC_PLG) || is_dir(CC_RAM);
    $cfg = is_file(CC_CFG) ? (@parse_ini_file(CC_CFG) ?: []) : [];
    $css = sd_read(CC_CSS);
    $black = sd_read(CC_BLACK);
    return [
        'installed' => $installed,
        'enabled'   => $installed && (($cfg['SERVICE'] ?? 'enabled') === 'enabled'),
        'file'      => CC_CSS,
        'hasFile'   => $css !== null,
        'lines'     => $css === null ? 0 : substr_count($css, "\n") + 1,
        'rules'     => $css === null ? 0 : count(sd_parse($css)),
        'blackLines'=> $black === null ? 0 : count(array_filter(explode("\n", $black), function ($l) { return trim($l) !== ''; })),
        'mtime'     => $css === null ? 0 : filemtime(CC_CSS),
    ];
}
function cc_set_enabled($on){
    if (!is_dir(CC_CONF)) return false;
    $ok = sd_write(CC_CFG, 'SERVICE="' . ($on ? 'enabled' : 'disabled') . '"');
    return $ok;
}
