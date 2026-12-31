$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$source = Join-Path $PSScriptRoot 'save-it-with-dot'
$files = @('plugin.json','mcp.json','assets/icon.png','skills/get-started/SKILL.md')
$manifest = Get-Content -Raw (Join-Path $source 'plugin.json') | ConvertFrom-Json
$ext = $manifest.extensions.'com.openai'
$ui = $ext.interface
$cases = $ext.review.test_cases
if ($ui.displayName.Length -gt 30 -or $ui.shortDescription.Length -gt 30 -or !$ui.shortDescription -or !$ui.displayName) { throw 'Check listing title and subtitle' }
if ($cases.positive.Count -ne 5 -or $cases.negative.Count -ne 3) { throw 'Expected five positive and three negative prompts' }
foreach ($case in $cases.positive) {
    if (!$case.expected_behavior -or $case.tools_triggered -notin @('recent_reels','search_reels')) { throw 'Check positive test cases' }
}
foreach ($case in ($cases.positive + $cases.negative)) {
    if (!$case.prompt -or !$case.description) { throw 'Missing test prompt or description' }
}
$server = (Get-Content -Raw (Join-Path $source 'mcp.json') | ConvertFrom-Json).mcpServers.'save-it-with-dot'
$auth = $server.extensions.'com.openai'.auth
if ($server.url -ne ($ui.websiteURL + 'mcp') -or $auth.type -ne 'oauth' -or $auth.client.mode -ne 'dcr') { throw 'Check OAuth configuration' }
foreach ($url in @($ui.websiteURL,$ui.supportURL,$ui.privacyPolicyURL,$ui.termsOfServiceURL,$auth.authorizationUrl,$auth.tokenUrl,$auth.registrationUrl)) {
    if (!$url -or !$url.StartsWith('https://') -or ([uri]$url).Host -ne ([uri]$server.url).Host) { throw 'Check public URLs' }
}
$target = Join-Path $PSScriptRoot 'save-it-with-dot-public.zip'
$temp = Join-Path $PSScriptRoot ("candidate-" + [guid]::NewGuid() + ".zip")
$archive = [IO.Compression.ZipFile]::Open($temp,'Create')
try {
    foreach ($name in $files) {
        $path = Join-Path $source $name
        if ((Get-Content -Raw $path) -match 'client_secret|BEGIN PRIVATE KEY|refresh_token|reviewer\.secret|@gmail\.com|whsec_') { throw "Check sensitive data in $name" }
        [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive,$path,$name)
    }
} finally { $archive.Dispose() }
$archive = [IO.Compression.ZipFile]::OpenRead($temp)
try {
    if ($archive.Entries.Count -ne $files.Count) { throw 'Unexpected archive contents' }
    foreach ($name in $files) {
        $stream = $archive.GetEntry($name).Open()
        try {
            if ((Get-FileHash -InputStream $stream).Hash -ne (Get-FileHash (Join-Path $source $name)).Hash) { throw "Archive mismatch in $name" }
        } finally { $stream.Dispose() }
    }
} finally { $archive.Dispose() }
Move-Item -LiteralPath $temp -Destination $target -Force
Write-Output "Verified plugin $($manifest.version) with $($files.Count) files"
Get-FileHash -LiteralPath $target
