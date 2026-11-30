# Install

## DMG Install

1. Download [Chiselo 0.1.29 for Apple Silicon](https://github.com/JunZhaoNathan/Chiselo/releases/download/v0.1.29/Chiselo-0.1.29.dmg).
2. Open the DMG.
3. Drag `Chiselo.app` to `Applications`.
4. Launch Chiselo from `Applications`.

Public packages are Developer ID signed, Apple notarized, and stapled.
If macOS reports that the app is damaged, download the official package again.

Older builds, including 0.1.28, can use `检查更新…`.

The DMG includes `README.txt` and `更新说明.txt` with the current install, signing, and release notes.

## Build Locally

```bash
swift build
swift run Chiselo
```

## Package Locally

```bash
scripts/package-dmg.sh
```

For a notarized release package:

```bash
CHISELO_NOTARIZE=1 scripts/package-dmg.sh
```

Outputs for the current release:

```text
outputs/Chiselo.app
outputs/Chiselo-0.1.29.dmg
outputs/Chiselo-0.1.29-macOS-arm64-appcast.xml
outputs/latest/appcast-arm64.xml
```

Publish the update feed after packaging:

```bash
scripts/publish-r2-release.sh
scripts/verify-online-update.sh
```

Custom output directory:

```bash
OUTPUT_DIR=/path/to/output scripts/package-dmg.sh
```
