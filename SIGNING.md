# Signing & verification

- Package: `me.hyunseob.droidpod`
- Signing certificate: `CN=DroidPod Release, O=DroidPod, C=BD` (rotated 2026-12-28; releases up to v0.14.4 used the previous certificate, so uninstall that build before installing a newer one — Android cannot update across signers).
- Signing certificate SHA-256: `E3:6D:02:AA:83:0C:AD:25:2C:E4:D9:43:20:FF:95:38:A7:DC:AA:0F:C5:C9:82:17:72:1C:76:FB:36:08:B3:B8`
- Each release publishes `SHA256SUMS.txt`; verify the APK hash there before installing.
- Verify every download against `SHA256SUMS.txt` in the GitHub release. Obtainium config: `obtainium.json` (certificate hash pinned).
