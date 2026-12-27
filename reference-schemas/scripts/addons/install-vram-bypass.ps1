#!/usr/bin/env powershell
# Installs the registered VRAM Budget Override addon into the live WWE 2K26 folder.
# Run only when the owner authorizes the install and the game is closed.
# Backs up the loader and addons.txt first, copies the new loader and the plugin,
# selects the plugin in addons.txt, and verifies every written hash.
$ErrorActionPreference = 'Stop'
$game = 'C:\SteamLibrary\steamapps\common\WWE 2K26'
$build = 'C:\nt100-codebasemain\loaders\Secure-DataCtrlLink-WWE2K26\build'
$loader = Join-Path $build 'dinput8.dll'
$plugin = Join-Path $build 'plugins\AuroraForge.VramBypass.ftrib'
$pluginsDir = Join-Path $game 'plugins'
$addons = Join-Path $pluginsDir 'addons.txt'
$stamp = (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ')
$backup = "C:\nt100-codebasemain\.local\backups\vram-install-$stamp"
$sha = { param($p) (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLower() }

$proc = Get-Process -Name 'WWE2K26_x64' -ErrorAction SilentlyContinue
if ($proc) { throw 'WWE 2K26 is running; close it before installing.' }
foreach ($p in @($loader, $plugin)) { if (-not (Test-Path -LiteralPath $p)) { throw "missing build artifact: $p" } }

New-Item -ItemType Directory -Force -Path $backup | Out-Null
Copy-Item -LiteralPath (Join-Path $game 'dinput8.dll') -Destination (Join-Path $backup 'dinput8.dll')
Copy-Item -LiteralPath $addons -Destination (Join-Path $backup 'addons.txt')
$pre = @{
  loader = & $sha (Join-Path $backup 'dinput8.dll')
  addons = & $sha (Join-Path $backup 'addons.txt')
}
"backup=$backup"

Copy-Item -LiteralPath $loader -Destination (Join-Path $game 'dinput8.dll') -Force
Copy-Item -LiteralPath $plugin -Destination (Join-Path $pluginsDir 'AuroraForge.VramBypass.ftrib') -Force
$lines = Get-Content -LiteralPath $addons
if ($lines -notcontains 'AuroraForge.VramBypass.ftrib') {
  $lines += 'AuroraForge.VramBypass.ftrib'
  [IO.File]::WriteAllLines($addons, $lines, (New-Object Text.UTF8Encoding($false)))
}

$post = @{
  loader = & $sha (Join-Path $game 'dinput8.dll')
  plugin = & $sha (Join-Path $pluginsDir 'AuroraForge.VramBypass.ftrib')
  addons = & $sha $addons
}
if ($post.loader -ne (& $sha $loader)) { throw 'loader hash mismatch after copy' }
if ($post.plugin -ne (& $sha $plugin)) { throw 'plugin hash mismatch after copy' }
"loader $($pre.loader) -> $($post.loader)"
"plugin $($post.plugin)"
"addons $($post.addons)"
"backup $($pre.loader) $($pre.addons)"
