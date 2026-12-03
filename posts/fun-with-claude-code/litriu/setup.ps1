#Requires -Version 7
# Downloads the English, Irish and Greek dictionaries into dict/, and builds the tech word list from cspell's. Safe to run again.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$english = 'https://github.com/en-wl/wordlist/releases/download/rel-2026.02.25/hunspell-en_GB-ise-2026.02.25.zip'
$irish = 'https://github.com/kscanne/gaelspell/releases/download/v5.1/hunspell-ga-5.1.zip'
$greek = 'https://raw.githubusercontent.com/LibreOffice/dictionaries/8236765eb34de01083e0554c3ccafa6d8ff1ee18/el_GR'
$cspell = 'https://raw.githubusercontent.com/streetsidesoftware/cspell-dicts/498d2b4fe97816860beae66463131fd59be9d133/dictionaries'

# cspell-tools' plaintext output rather than src/: it has already split `[Microsoft.PowerShell.ExecutionPolicy]::Bypass`
# and multi-word company names into words, which no regex here would do as well.
# npm is left out: its package names include lorem-ipsum spam scopes, and "unde" or "odit" would hide typos of "under" and "edit".
$techLists = @(
  'software-terms/dict/softwareTerms.txt'
  'software-terms/dict/software-tools.txt'
  'software-terms/dict/networkingTerms.txt'
  'software-terms/dict/webServices.txt'
  'fullstack/dict/fullstack.txt'
  'git/dict/git-terms.txt'
  'powershell/dict/powershell.txt'
  'dotnet/dict/dotnet.txt'
  'typescript/dict/typescript.txt'
  'node/dict/node.txt'
  'companies/dict/companies.txt'
)
# Known misspellings, each mapped to its fix: read only to keep them out of the tech list, never written to dict/.
$typoLists = @(
  'software-terms/dict/cspell-corrections.yaml'
  'en-common-misspellings/src/crate-ci/typos/words.csv'
)

# English and Irish as litriu reads them; Greek as upstream ships it, before the re-encode below.
$sha256 = @{
  'en_GB-ise.aff'           = 'e5478627cc7413a2874134b518c9a3dc667a8886414c72ed47eea65185bd3a88'
  'en_GB-ise.dic'           = '4fdb00d235ac2f0634f455f757ba15036261f1557e1b693ac264ee42dbd7c7eb'
  'ga_IE.aff'               = '3a0b3dec57e2e293ed2122286a5bd07c274415920d737b7ec4081c63cda9b478'
  'ga_IE.dic'               = '3ca59ca30da8875020f83697d9f817d44b4efa02d78fe9fb52a2c5a86527349d'
  'el_GR.aff'               = '868dfe13ad7d34251915a745e44d38542831463d56e60732ba3a5bc1dcca582a'
  'el_GR.dic'               = 'e5b9b9c2cf05bbc59e03fe302b462dae85968f822f4fc219a8ed2879d6943720'
  'softwareTerms.txt'       = '8061b9f768a9b9ec70b0468431278aa7b0e30a65d024f39042f7b26295b71378'
  'software-tools.txt'      = '9c0e5c9249ff8ad2e3561f270a45d788931278dc81593bc2b26b3c893b303576'
  'networkingTerms.txt'     = 'ee74deb04d179b2baa79b0de7c39c1971cf80fde6551ab3c11151820b95cc6a1'
  'webServices.txt'         = 'c8662aad00c2ed7bd5d4af79ef78cb29f2d9ed7ea506c7f682f61a939cf5dc89'
  'fullstack.txt'           = '3af1d8bebc29e300b63ef97c73200b542f4224c04b07281a70f82619a4be81e3'
  'git-terms.txt'           = 'a1a0f93df53c1c3f596cae62bece4fbdc050447e5bce462973203f9398d02335'
  'powershell.txt'          = '910ecdea2328e72d5c73403f9207feb1168182fa57901c2362ab2ea3c6ecb87e'
  'dotnet.txt'              = '0c622a94cae8b09c5febb0b76b79bd109fbfea7e5569b0127b6cfe1695ab9bea'
  'typescript.txt'          = 'b26553dddacb1b142c169f0a54115e5a3ec15f045ed775157152f61fca743db3'
  'node.txt'                = 'e19eb492df0ec3d3ccb44f043779c8b94a1abead4862b86c4e4758c391a805ed'
  'companies.txt'           = '8823cc3ac1a336f14f8a7cb6d7ca1d0aa1e6393f1d7af3d105e04c3c0e22d99b'
  'cspell-corrections.yaml' = '282ba118deab71113486d062438e71928ea6b26c04b961539fb95e250bbb0ae8'
  'words.csv'               = 'cd6faceb8f5d02702210c426d92a891f777c2c0bdb7d8ec6ceaf01e72b8a9cbe'
}

# Claude Code's `$.fs.read` refuses a file over 4 MiB, and the Greek word list is about 19 MB once in UTF-8.
$maxChunk = 3.5MB

# The pairs check.ts tries first in a suggestion: a cspell word that one of them turns into SCOWL's is an American spelling.
$transatlantic = @(@('or', 'our'), @('iz', 'is'), @('yz', 'ys'), @('er', 're'), @('og', 'ogue'), @('ense', 'ence'), @('el', 'ell'), @('ment', 'ement'))

$dict = Join-Path $PSScriptRoot 'dict'
$tmp = Join-Path ([IO.Path]::GetTempPath()) "litriu-setup-$PID"
New-Item -ItemType Directory $tmp -Force | Out-Null
$utf8 = [Text.UTF8Encoding]::new($false)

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

# Every form SCOWL accepts, case kept. Its affix file is single-letter flags with no continuation classes,
# so prefix, suffix and their cross product cover it; the result matches nspell's own expansion word for word.
function Get-EnglishForms([string]$aff, [string]$dic) {
  $rules = @{}
  foreach ($line in [IO.File]::ReadAllLines($aff, $utf8)) {
    $f = $line -split '\s+'
    if ($f[0] -notin 'PFX', 'SFX') { continue }
    if ($f.Count -eq 4 -and $f[2] -in 'Y', 'N') {
      $rules[$f[1]] = @{ suffix = $f[0] -eq 'SFX'; cross = $f[2] -eq 'Y'; list = [Collections.Generic.List[object]]::new() }
      continue
    }
    $cond = if ($f[0] -eq 'SFX') { [regex]"$($f[4])`$" } else { [regex]"^$($f[4])" }
    $rules[$f[1]].list.Add(@{ strip = $f[2] -replace '^0$'; add = ($f[3] -replace '^0$').Split('/')[0]; cond = $cond })
  }
  $apply = {
    param([string]$word, $rule)
    foreach ($r in $rule.list) {
      if (!$r.cond.IsMatch($word)) { continue }
      if ($rule.suffix) { if ($word.EndsWith($r.strip)) { $word.Substring(0, $word.Length - $r.strip.Length) + $r.add } }
      elseif ($word.StartsWith($r.strip)) { $r.add + $word.Substring($r.strip.Length) }
    }
  }
  $forms = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
  $lines = [IO.File]::ReadAllLines($dic, $utf8)
  foreach ($entry in $lines[1..($lines.Length - 1)]) {
    $word, $flags = $entry.Split('/', 2)
    $null = $forms.Add($word)
    $own = @(if ($flags) { foreach ($c in $flags.ToCharArray()) { if ($rules.ContainsKey("$c")) { $rules["$c"] } } })
    $prefixes = @($own | Where-Object { !$_.suffix })
    foreach ($p in $prefixes) { foreach ($w in & $apply $word $p) { $null = $forms.Add($w) } }
    foreach ($s in $own | Where-Object suffix) {
      foreach ($w in & $apply $word $s) {
        $null = $forms.Add($w)
        if ($s.cross) { foreach ($p in $prefixes | Where-Object cross) { foreach ($pw in & $apply $w $p) { $null = $forms.Add($pw) } } }
      }
    }
  }
  return , $forms
}

# One slip away: two neighbours swapped, a doubled letter typed once, a single letter typed twice.
function Get-Slips([string]$w) {
  for ($i = 0; $i + 1 -lt $w.Length; $i++) {
    if ($w[$i] -ne $w[$i + 1]) { $w.Substring(0, $i) + $w[$i + 1] + $w[$i] + $w.Substring($i + 2) }
    else { $w.Remove($i, 1) }
  }
  for ($i = 0; $i -lt $w.Length; $i++) { $w.Insert($i, "$($w[$i])") }
}

# Hunspell .dic, no affix flags. Every filter here exists because a word that reaches the list is accepted for good,
# typo or not, and nothing downstream gets a second look.
function ConvertTo-TechDic($forms) {
  $lowerForms = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
  $anyCase = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
  foreach ($f in $forms) {
    $low = $f.ToLowerInvariant()
    $null = $anyCase.Add($low)
    if ($f -ceq $low) { $null = $lowerForms.Add($f) }
  }
  $typos = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
  foreach ($line in [IO.File]::ReadAllLines((Join-Path $tmp 'words.csv'), $utf8)) { $null = $typos.Add($line.Split(',')[0].ToLowerInvariant()) }
  $yaml = [IO.File]::ReadAllText((Join-Path $tmp 'cspell-corrections.yaml'), $utf8)
  foreach ($m in [regex]::Matches($yaml, '(?m)^\s*-\s*([^\s>]+?)->')) { $null = $typos.Add($m.Groups[1].Value.ToLowerInvariant()) }

  $seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
  foreach ($list in $techLists) {
    foreach ($raw in [IO.File]::ReadAllLines((Join-Path $tmp (Split-Path $list -Leaf)), $utf8)) {
      $line = ($raw -replace '#.*$').Trim()
      # `!` forbids a word, and `*` or `+` mark a fragment that only exists inside a compound.
      if (!$line -or $line.StartsWith('!') -or $line -match '[*+]') { continue }
      # check.ts splits on hyphens and checks each half, so a hyphenated entry is only ever looked up in parts.
      foreach ($token in $line.TrimStart('~') -split '[\s-]+') { if ($token) { $null = $seen.Add($token) } }
    }
  }

  $words = [Collections.Generic.SortedSet[string]]::new([StringComparer]::Ordinal)
  foreach ($w in $seen) {
    $low = $w.ToLowerInvariant()
    # Only what check.ts would ever ask about: its WORD shape, at least two letters, and not an identifier like `TypeScript`.
    if ($w -notmatch "^\p{L}+(?:'\p{L}+)*$" -or $w -cmatch '^.\p{L}*\p{Lu}') { continue }
    # Two letters is where "fo", "ot" and "si" live.
    if ($w.Length -lt 3) { continue }
    # A capitalised entry adds nothing once its lower case is in: nspell accepts "Kubectl" from "kubectl".
    if ($w -cne $low -and $seen.Contains($low)) { continue }
    if ($typos.Contains($low) -or $forms.Contains($w) -or $forms.Contains($low)) { continue }
    # cspell is American: "colorful" and "initialize" would undo en-IE.
    $american = $false
    foreach ($pair in $transatlantic) {
      for ($at = $low.IndexOf($pair[0]); $at -ne -1 -and !$american; $at = $low.IndexOf($pair[0], $at + 1)) {
        $american = $anyCase.Contains($low.Substring(0, $at) + $pair[1] + $low.Substring($at + $pair[0].Length))
      }
    }
    if ($american) { continue }
    # A slip of a word of three letters or fewer is the commonest typo there is ("hee", "iis", "nill"),
    # and a stuttered first or last letter ("mmistakes", "appointedd") is the next. Rarer English words are left to the typo lists.
    if (@(Get-Slips $low | Where-Object { $_.Length -le 3 -and $lowerForms.Contains($_) }).Count) { continue }
    if ($low.Length -gt 3 -and (($low[0] -eq $low[1] -and $lowerForms.Contains($low.Substring(1))) -or
        ($low[-1] -eq $low[-2] -and $lowerForms.Contains($low.Substring(0, $low.Length - 1))))) { continue }
    $null = $words.Add($w)
  }
  return "$($words.Count)`n" + ($words -join "`n") + "`n"
}

try {
  Write-Host 'Downloading...'
  Expand-Archive (Save-Download $english 'en.zip') $tmp -Force
  Expand-Archive (Save-Download $irish 'ga.zip') $tmp -Force
  $null = Save-Download "$greek/el_GR.aff" 'el_GR.aff'
  $null = Save-Download "$greek/el_GR.dic" 'el_GR.dic'
  foreach ($list in $techLists + $typoLists) { $null = Save-Download "$cspell/$list" (Split-Path $list -Leaf) }
  foreach ($name in $sha256.Keys) { Assert-Hash (Join-Path $tmp $name) }

  # Built before anything is copied, so a failure here leaves dict/ as it was.
  Write-Host 'Building the tech word list...'
  $forms = Get-EnglishForms (Join-Path $tmp 'en_GB-ise.aff') (Join-Path $tmp 'en_GB-ise.dic')
  $tech = ConvertTo-TechDic $forms

  foreach ($name in 'en_GB-ise.aff', 'en_GB-ise.dic', 'ga_IE.aff', 'ga_IE.dic') {
    Copy-Item (Join-Path $tmp $name) $dict
  }
  [IO.File]::WriteAllText((Join-Path $dict 'tech.dic'), $tech, $utf8)

  # `$.fs.read` decodes text as UTF-8 and upstream Greek is ISO 8859-7, so the affix file's SET line changes with it.
  $iso = [Text.Encoding]::GetEncoding('iso-8859-7')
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
