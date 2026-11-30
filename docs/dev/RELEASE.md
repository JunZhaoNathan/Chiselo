# Release Guide

## Before Release

Run:

```bash
scripts/release-preflight.sh
```

## Build DMG

```bash
CHISELO_NOTARIZE=1 scripts/package-dmg.sh
```

Confirm the current release (version comes from `config/release.json`):

```bash
VERSION="$(node -p "require('./config/release.json').version")"
codesign --verify --deep --strict --verbose=2 outputs/Chiselo.app
hdiutil verify "outputs/Chiselo-$VERSION.dmg"
xcrun stapler validate "outputs/Chiselo-$VERSION.dmg"
spctl --assess --type open --context context:primary-signature --verbose=4 "outputs/Chiselo-$VERSION.dmg"
plutil -p outputs/Chiselo.app/Contents/Info.plist | rg 'SUPublicEDKey|SUFeedURL|CFBundleShortVersionString|CFBundleVersion'
scripts/verify-online-update.sh --local-only
```

Packaging and publishing both run this local update check. It verifies the packaged version/build/feed, identical versioned/latest appcasts, item and enclosure versions, archive size, and Ed25519 archive signature before any upload. The release generator currently emits one item with one enclosure per architecture. Local validation does not replace signing/notarization or the full release preflight.

## Publish Update Feed

Sparkle updates are not live until the DMG and appcast are uploaded to the download bucket.

To create the checksum and release manifest without uploading:

```bash
scripts/publish-r2-release.sh --prepare-only
```

```bash
scripts/publish-r2-release.sh
scripts/verify-online-update.sh
```

Publishing checks the app/DMG signatures, stapled notarization ticket, and Gatekeeper assessment before the first upload. `--prepare-only` can still generate local metadata before notarization. For notarization, configure `CHISELO_NOTARY_PROFILE` with an existing notarytool Keychain profile, or set `CHISELO_NOTARY_KEY`, `CHISELO_NOTARY_KEY_ID`, and `CHISELO_NOTARY_ISSUER` locally. Never commit signing credentials.

The online verification must pass before telling users to use `检查更新…`.

Chiselo keeps the Sparkle application update menu and scheduled checks for configured release bundles. The development bundle created by `script/build_and_run.sh` has no update configuration and does not start Sparkle. Application updates may require a restart; this is not live replacement of JavaScript in an open document.

The current release is version `0.1.29`, build `29`. Rebuilding an already published build number does not create another update for users on that build. Increment the build number for each release and keep the existing signing key for routine releases.

## GitHub Release

1. Create a release tag such as `v0.1.29`.
2. Create a GitHub release from that tag.
3. Upload `outputs/Chiselo-0.1.29.dmg`.
4. Include release notes from `docs/releases/RELEASE_NOTES_0.1.29_PREVIEW.md` for the current release.
5. Upload the generated Sparkle appcast, such as `outputs/latest/appcast-arm64.xml`, to the feed URL written into `SUFeedURL`, or run `scripts/publish-r2-release.sh`.
6. Run `scripts/verify-online-update.sh`.
7. Do not mark downloadable public builds as `Pre-release`. GitHub's `/releases/latest` endpoint ignores prereleases, so website download buttons should point at a normal latest release.

Do not commit `.app` or `.dmg` binaries to the repository. Upload them as release assets.

For first-time publishing, use [GITHUB_PUBLISHING.md](GITHUB_PUBLISHING.md).

For routine update pushes after the repository exists, use [GITHUB_UPDATE_WORKFLOW.md](GITHUB_UPDATE_WORKFLOW.md).
