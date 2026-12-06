# EasyTier Link Android UI V2

The UI is based on the fork's `android-split-dns` release lineage, retains the Android application ID and per-profile split DNS, and does not modify the network engine. The launch icon stays unchanged until the new artwork is approved.

## Review

- Build the frontend: `pnpm -r --filter easytier-gui... build`.
- On the cover display, verify overview, network cards, scoped peer list and individual peer details.
- On the inner display, verify navigation and the list–detail split. Try fold/unfold and a narrow split-screen window while a peer is selected or a configuration is being edited. No network operation should be triggered by changing the viewport.
- Check real VPN grant/retry, native back navigation, status-bar insets and launcher resources on a vivo X Fold6 before release.
- The review workflow produces an **unsigned** APK for verification, not a public release.

## Signing

The shipped Android Link 2.6.4-dns.1 certificate is not the checkout's fallback signing certificate. Do not distribute a fallback-signed APK as an upgrade. Supply the original certificate's private key to the release environment (never commit it or put it in chat). Gradle supports `EASYTIER_ANDROID_KEYSTORE_PATH`, `EASYTIER_ANDROID_STORE_PASSWORD`, `EASYTIER_ANDROID_KEY_ALIAS` and `EASYTIER_ANDROID_KEY_PASSWORD`. In CI, the path should point to a runner-only file decoded from a protected `EASYTIER_ANDROID_KEYSTORE_B64` secret. Do not enable unsigned review mode for release.

Before publishing, verify the candidate with `apksigner verify --print-certs` and verify the existing published APK separately. Require identical signer certificate digests, the application ID `com.rayedeng.easytier`, and a strictly higher versionCode. The candidate is intended to be `2.6.4-dns.2`.
