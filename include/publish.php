<?php
/* Style Deck: rebuild what the pages load (/usr/local/emhttp/plugins/style.deck/live) from your files on the flash.
   Run by the .plg at install and at every boot (RAM is empty after a reboot). */
require_once __DIR__ . '/sd.php';
sd_publish();
echo "Style Deck: " . (is_file(SD_CSS) ? 'your CSS is loaded (' . count(sd_parse(sd_read(SD_CSS))) . ' rules).' : 'no CSS yet; open Settings > Style Deck to set it up.') . "\n";
