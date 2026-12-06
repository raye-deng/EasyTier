# Android DNS and subnet routes

Network details now exposes DNS separately from subnet routing. The DNS selector uses split DNS zones mapped to existing local TCP forwarding entries; the IPv4 policy is independent from upstream selection and applies to descendants of a marked zone. Edit previews explain shared endpoint impact. Do not infer runtime availability from configuration.

Subnet routing distinguishes read-only advertisements from peers in the active profile, local manual IPv4 routes, and locally advertised (optionally mapped) subnets. The existing Android VPN status supplies the installed route list when a snapshot for this profile is available. Report unknown state when it is not available; an installed prefix is not an end-to-end connectivity check. A subnet advertisement does not change ACL. The GUI preserves existing per-CIDR access lists on round trip.

Staging an edit does not write or change the running instance. Save only stores the existing local profile without changing its enabled state or restarting it; saving and applying a running profile may restart it. Managed profiles are read-only. A saved-but-not-applied change can be reviewed and applied on a later visit. Changes are rebased only over unrelated changes to the saved profile; simultaneous edits to the same field are rejected.

Regression commands (Node 24+):
`node --test easytier-gui/src/components/android-network-{dns.test.mts,routes.test.mjs,draft.test.mjs}`
`cargo test -p easytier --lib test_android_dns_and_proxy_metadata_round_trip`

For a native smoke test on Fold6, choose a rule or route, change the draft, fold and unfold, and confirm selection and edits survive and Back does not alter the VPN. Repeat connected and disconnected, with and without a VPN snapshot, and verify save-only, apply, same-prefix peers, and a shared forwarding entry. Do not use live profile secrets in QA fixtures or screenshots.
