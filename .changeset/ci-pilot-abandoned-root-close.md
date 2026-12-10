---
"@osstack/cli": patch
---

The production CI pilot now closes cancelled, abandoned, or failed root Missions that never launched a push or PR creation at their terminal time or when stop evidence arrives, so the open-root count and `release_expiring` clear. Roots that launched either operation still need a CI close or merge event, and every bound root still uses one of the five slots.
