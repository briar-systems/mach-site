$url = "https://raw.githubusercontent.com/briar-systems/mach/main/dist/install.ps1"
for ($try = 0; ; $try++) {
    try { $script = irm $url; break } catch { if ($try -ge 5) { throw } }
    Start-Sleep -Seconds ([math]::Pow(2, $try))
}
iex $script
