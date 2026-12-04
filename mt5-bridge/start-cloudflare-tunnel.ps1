# TAMAS AI - Cloudflare Quick Tunnel launcher
# Exposes the local MT5 Bridge through a temporary HTTPS Cloudflare Tunnel.
# Keep this window open while TAMAS AI uses the Bridge.

$ErrorActionPreference = "Stop"

$cloudflared = Get-Command cloudflared -ErrorAction SilentlyContinue
if (-not $cloudflared) {
    Write-Host "cloudflared is not installed."
    Write-Host "Install it from an elevated PowerShell with:"
    Write-Host "winget install --id Cloudflare.cloudflared -e"
    exit 1
}

Write-Host "Starting Cloudflare Quick Tunnel to http://127.0.0.1:8787 ..."
Write-Host "Wait for the https://....trycloudflare.com URL and send that URL to the TAMAS AI setup."
Write-Host "Keep this window open. Press Ctrl+C only when you want to stop the tunnel."
& $cloudflared.Source tunnel --url http://127.0.0.1:8787
