#!/bin/sh
# Downloads the English, Irish and Greek dictionaries into dict/. Safe to run again.
# Needs curl, unzip and iconv.
set -eu

english=https://github.com/en-wl/wordlist/releases/download/rel-2026.02.25/hunspell-en_GB-ise-2026.02.25.zip
irish=https://github.com/kscanne/gaelspell/releases/download/v5.1/hunspell-ga-5.1.zip
greek=https://raw.githubusercontent.com/LibreOffice/dictionaries/8236765eb34de01083e0554c3ccafa6d8ff1ee18/el_GR

# Claude Code's `$.fs.read` refuses a file over 4 MiB, and the Greek word list is about 19 MB once in UTF-8.
max_chunk=3670016

dict="$(cd "$(dirname "$0")" && pwd)/dict"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

check() {
  # macOS has shasum and no sha256sum; most Linux has both.
  got=$( (sha256sum "$tmp/$1" 2>/dev/null || shasum -a 256 "$tmp/$1") | cut -d ' ' -f 1)
  if [ "$got" != "$2" ]; then
    echo "$1 has SHA-256 $got, expected $2. Nothing was written to dict/." >&2
    exit 1
  fi
}

echo 'Downloading...'
curl -fsSL -o "$tmp/en.zip" "$english"
curl -fsSL -o "$tmp/ga.zip" "$irish"
curl -fsSL -o "$tmp/el_GR.aff" "$greek/el_GR.aff"
curl -fsSL -o "$tmp/el_GR.dic" "$greek/el_GR.dic"
unzip -qo "$tmp/en.zip" en_GB-ise.aff en_GB-ise.dic -d "$tmp"
unzip -qo "$tmp/ga.zip" ga_IE.aff ga_IE.dic -d "$tmp"

# English and Irish as litriu reads them; Greek as upstream ships it, before the re-encode below.
check en_GB-ise.aff e5478627cc7413a2874134b518c9a3dc667a8886414c72ed47eea65185bd3a88
check en_GB-ise.dic 4fdb00d235ac2f0634f455f757ba15036261f1557e1b693ac264ee42dbd7c7eb
check ga_IE.aff 3a0b3dec57e2e293ed2122286a5bd07c274415920d737b7ec4081c63cda9b478
check ga_IE.dic 3ca59ca30da8875020f83697d9f817d44b4efa02d78fe9fb52a2c5a86527349d
check el_GR.aff 868dfe13ad7d34251915a745e44d38542831463d56e60732ba3a5bc1dcca582a
check el_GR.dic e5b9b9c2cf05bbc59e03fe302b462dae85968f822f4fc219a8ed2879d6943720

cp "$tmp/en_GB-ise.aff" "$tmp/en_GB-ise.dic" "$tmp/ga_IE.aff" "$tmp/ga_IE.dic" "$dict/"

# `$.fs.read` decodes text as UTF-8 and upstream Greek is ISO 8859-7, so the affix file's SET line changes with it.
# Converted to files first: in a pipe, a failed iconv would go unnoticed under set -e.
iconv -f ISO-8859-7 -t UTF-8 "$tmp/el_GR.aff" > "$tmp/el_GR.utf8.aff"
iconv -f ISO-8859-7 -t UTF-8 "$tmp/el_GR.dic" > "$tmp/el_GR.utf8.dic"
sed 's/^SET .*/SET UTF-8/' "$tmp/el_GR.utf8.aff" > "$dict/el_GR.aff"

# Split at line boundaries, each chunk opening with its own word count as a Hunspell .dic must.
# LC_ALL=C makes awk's length() count bytes, not characters, since the limit is in bytes.
LC_ALL=C awk -v max="$max_chunk" -v base="$dict/el_GR" '
  function flush(  i, file) {
    file = base "." chunk ".dic"
    print n > file
    for (i = 1; i <= n; i++) print word[i] > file
    close(file)
    chunk++
    n = 0
    size = 0
  }
  BEGIN { chunk = 0 }
  NR > 1 {
    if (size + length($0) + 1 > max) flush()
    word[++n] = $0
    size += length($0) + 1
  }
  END { flush() }
' "$tmp/el_GR.utf8.dic"

echo "Dictionaries are in $dict. Start a new Claude Code session to load them."
