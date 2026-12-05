# Rebuilds the custom Apex Rust -> WebAssembly bitboard engine and copies it to assets/engine/custom/
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
cargo build --release --target wasm32-unknown-unknown --lib --manifest-path "$PSScriptRoot\Cargo.toml"
New-Item -ItemType Directory -Force -Path "$Root\assets\engine\custom" | Out-Null
Copy-Item -Force "$PSScriptRoot\target\wasm32-unknown-unknown\release\apex_engine.wasm" "$Root\assets\engine\custom\apex_engine.wasm"
Write-Host "Built and updated $Root\assets\engine\custom\apex_engine.wasm"
