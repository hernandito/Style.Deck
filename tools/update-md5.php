<?php
/*
 * Refresh every <MD5> and <SHA256> in style.deck.plg from the file its <URL> points at
 * (a <SHA256> is added after the <MD5> where there is none yet). Unraid's plugin manager checks both;
 * Community Applications requires the MD5 and asked for the SHA256 too.
 *
 *   php tools/update-md5.php            use the files in the working folder
 *   php tools/update-md5.php <git-ref>  use the bytes committed at <git-ref> (e.g. a tag)
 *
 * Normally you don't need this: the release workflow does the same on every push to main.
 * The hashes must be of the committed files (LF line endings), not a Windows CRLF working copy.
 */
$repo = dirname(__DIR__);
$plg  = "$repo/style.deck.plg";
$ref  = $argv[1] ?? null;
$xml  = file_get_contents($plg);

$changed = 0; $missing = 0;
$xml = preg_replace_callback('#(<URL>&src;/([^<]+)</URL>)<MD5>([0-9a-f]{32})</MD5>(?:<SHA256>([0-9a-f]{64})</SHA256>)?#', function ($m) use ($repo, $ref, &$changed, &$missing) {
    $path = $m[2];
    if ($ref) {
        $cmd = 'git -c safe.directory=' . escapeshellarg($repo) . ' -C ' . escapeshellarg($repo) . ' show ' . escapeshellarg("$ref:$path") . ' 2>/dev/null';
        $bytes = shell_exec($cmd);
    } else {
        $bytes = @file_get_contents("$repo/$path");
    }
    if ($bytes === null || $bytes === false || $bytes === '') { $missing++; fwrite(STDERR, "missing: $path\n"); return $m[0]; }
    $md5 = md5($bytes); $sha = hash('sha256', $bytes);
    if ($md5 !== $m[3] || ($m[4] ?? '') !== $sha) { $changed++; printf("%-28s %s %s\n", $path, $md5, $sha); }
    return "$m[1]<MD5>$md5</MD5><SHA256>$sha</SHA256>";
}, $xml);

if ($missing) { fwrite(STDERR, "$missing file(s) missing - plg not written\n"); exit(1); }
if ($changed) { file_put_contents($plg, $xml); echo "updated $changed file(s) in style.deck.plg\n"; }
else echo "no changes: every MD5 and SHA256 matches\n";
