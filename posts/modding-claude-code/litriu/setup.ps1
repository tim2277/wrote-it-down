#Requires -Version 7
# Downloads the English, Irish and Greek dictionaries into dict/. Safe to run again.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$english = 'https://github.com/en-wl/wordlist/releases/download/rel-2026.02.25/hunspell-en_GB-ise-2026.02.25.zip'
$irish = 'https://github.com/kscanne/gaelspell/releases/download/v5.1/hunspell-ga-5.1.zip'
$greek = 'https://raw.githubusercontent.com/LibreOffice/dictionaries/8236765eb34de01083e0554c3ccafa6d8ff1ee18/el_GR'

# English and Irish as litriu reads them; Greek as upstream ships it, before the re-encode below.
$sha256 = @{
  'en_GB-ise.aff' = 'e5478627cc7413a2874134b518c9a3dc667a8886414c72ed47eea65185bd3a88'
  'en_GB-ise.dic' = '4fdb00d235ac2f0634f455f757ba15036261f1557e1b693ac264ee42dbd7c7eb'
  'ga_IE.aff'     = '3a0b3dec57e2e293ed2122286a5bd07c274415920d737b7ec4081c63cda9b478'
  'ga_IE.dic'     = '3ca59ca30da8875020f83697d9f817d44b4efa02d78fe9fb52a2c5a86527349d'
  'el_GR.aff'     = '868dfe13ad7d34251915a745e44d38542831463d56e60732ba3a5bc1dcca582a'
  'el_GR.dic'     = 'e5b9b9c2cf05bbc59e03fe302b462dae85968f822f4fc219a8ed2879d6943720'
}

# Claude Code's `$.fs.read` refuses a file over 4 MiB, and the Greek word list is about 19 MB once in UTF-8.
$maxChunk = 3.5MB

$dict = Join-Path $PSScriptRoot 'dict'
$tmp = Join-Path ([IO.Path]::GetTempPath()) "litriu-setup-$PID"
New-Item -ItemType Directory $tmp -Force | Out-Null

function Save-Download([string]$url, [string]$name) {
  $path = Join-Path $tmp $name
  Invoke-WebRequest $url -OutFile $path
  return $path
}

function Assert-Hash([string]$path) {
  $want = $sha256[(Split-Path $path -Leaf)]
  $got = (Get-FileHash $path -Algorithm SHA256).Hash.ToLower()
  if ($got -ne $want) { throw "$path has SHA-256 $got, expected $want. Nothing was written to dict/." }
}

try {
  Write-Host 'Downloading...'
  Expand-Archive (Save-Download $english 'en.zip') $tmp -Force
  Expand-Archive (Save-Download $irish 'ga.zip') $tmp -Force
  $null = Save-Download "$greek/el_GR.aff" 'el_GR.aff'
  $null = Save-Download "$greek/el_GR.dic" 'el_GR.dic'
  foreach ($name in $sha256.Keys) { Assert-Hash (Join-Path $tmp $name) }

  foreach ($name in 'en_GB-ise.aff', 'en_GB-ise.dic', 'ga_IE.aff', 'ga_IE.dic') {
    Copy-Item (Join-Path $tmp $name) $dict
  }

  # `$.fs.read` decodes text as UTF-8 and upstream Greek is ISO 8859-7, so the affix file's SET line changes with it.
  $iso = [Text.Encoding]::GetEncoding('iso-8859-7')
  $utf8 = [Text.UTF8Encoding]::new($false)
  $aff = $iso.GetString([IO.File]::ReadAllBytes((Join-Path $tmp 'el_GR.aff'))) -replace '(?m)^SET .*$', 'SET UTF-8'
  [IO.File]::WriteAllText((Join-Path $dict 'el_GR.aff'), $aff, $utf8)

  # Split at line boundaries, each chunk opening with its own word count as a Hunspell .dic must.
  $lines = $iso.GetString([IO.File]::ReadAllBytes((Join-Path $tmp 'el_GR.dic'))).TrimEnd("`n").Split("`n")
  $chunks = [Collections.Generic.List[object]]::new()
  $chunk = [Collections.Generic.List[string]]::new()
  $size = 0
  foreach ($word in $lines[1..($lines.Length - 1)]) {
    $bytes = $utf8.GetByteCount($word) + 1
    if ($size + $bytes -gt $maxChunk) {
      $chunks.Add($chunk)
      $chunk = [Collections.Generic.List[string]]::new()
      $size = 0
    }
    $chunk.Add($word)
    $size += $bytes
  }
  $chunks.Add($chunk)
  for ($i = 0; $i -lt $chunks.Count; $i++) {
    $text = "$($chunks[$i].Count)`n" + ($chunks[$i] -join "`n") + "`n"
    [IO.File]::WriteAllText((Join-Path $dict "el_GR.$i.dic"), $text, $utf8)
  }

  Write-Host "Dictionaries are in $dict. Start a new Claude Code session to load them."
}
finally {
  Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
