# WiFi Signal Plus (Fork)

GNOME Shell extension that displays the WiFi generation (4/5/6/7) in the top bar, with detailed connection info in a popup menu.

> Fork of [JalilArfaoui/gnome-extension-wifi-signal-plus](https://github.com/JalilArfaoui/gnome-extension-wifi-signal-plus), maintained at [crazo7924/gnome-extension-wifi-signal-plus](https://github.com/crazo7924/gnome-extension-wifi-signal-plus).

## Features

- **WiFi generation in the top bar**, color-coded:
  - WiFi 4 (802.11n): gray
  - WiFi 5 (802.11ac): blue
  - WiFi 6/6E (802.11ax): green
  - WiFi 7 (802.11be): purple
- **Detailed popup menu**:
  - Speed (link bitrate) with a logarithmic gauge
  - Channel width (20/40/80/160/320 MHz)
  - Modulation (MCS index, spatial streams)
  - Signal strength (dBm) with quality rating and history graph
  - Security (WEP/WPA/WPA2/WPA3) and BSSID
  - Nearby access points with generation and frequency band per AP

## Requirements

- GNOME Shell 45–51
- NetworkManager
- `iw` (optional — without it the extension falls back to NetworkManager data only, and generation details are unavailable)

## How it works

Data comes from two sources:

- **NetworkManager (libnm)**: SSID, BSSID, frequency, signal strength, bitrate, security, connection state
- **`iw dev <interface> link` / `scan dump`** (spawned asynchronously): WiFi generation detection via the modulation scheme — HT → WiFi 4, VHT → WiFi 5, HE → WiFi 6, EHT → WiFi 7 — plus channel width, MCS index and spatial streams

## Installation

### From extensions.gnome.org

Install from [extensions.gnome.org](https://extensions.gnome.org/) (search for "WiFi Signal Plus").

### From source

```bash
git clone https://github.com/crazo7924/gnome-extension-wifi-signal-plus.git
cd gnome-extension-wifi-signal-plus
npm install
npm run install-extension
```

Then reload GNOME Shell (log out/in on Wayland) and enable the extension:

```bash
gnome-extensions enable wifi-signal-plus@crazo7924.github.io
```

## Development

The project is written in TypeScript, compiled to JavaScript with `tsc`. Development dependencies are managed with Nix + direnv (`flake.nix`, `.envrc`).

```bash
npm run build         # Clean, compile TS, format dist, copy assets
npm test              # Compile and run unit tests with node:test
npm run test:coverage # Run unit tests with Node coverage reporting
npx tsc --noEmit      # Type-check all source and test files
npm run lint          # ESLint on sources
npm run format:check  # Check Prettier formatting
npm run nested:safe   # Test in a nested GNOME Shell (isolated XDG_DATA_HOME)
npm run pack          # Build the zip for extensions.gnome.org submission
```

### Project structure

Pure TypeScript modules are kept free of `gi://` imports so they can be unit-tested directly in Node:

- `src/types.ts` — shared types, constants, and branded numeric helpers
- `src/wifiGeneration.ts` — `iw` output parsing and WiFi generation helpers
- `src/wifiMetrics.ts` — pure radio, signal, security, and display formatting helpers
- `src/wifiInfo.ts` — NetworkManager and `iw` subprocess adapter
- `src/extension.ts` — GNOME Shell panel indicator and popup menu controller
- `src/*.test.ts` — `node:test` unit tests for `wifiGeneration.ts` and `wifiMetrics.ts`

## License

[GPL-2.0](LICENSE)

- Copyright (C) Jalil Arfaoui <jalil@arfaoui.net>
- Copyright (C) 2026 Bharat Dev Burman <bharat.singh7924@gmail.com>
