---
description: One key to launch the newest /craftsman:auto goal.
model: sonnet
allowed-tools: Bash, Read
---

# Auto-go

The mod answers this with the newest `.craftsman/instructions/*.goal.txt` while this session's `/auto` marker is live (ARCH-MOD-02).

The mod is not running. If `.craftsman/sessions/<sid>/auto-active` is missing or its `at` is over 24 h old, say to run `/craftsman:auto <slug>`. Else print the newest goal file in a fenced block with its path and `wc -c`; the user pastes it (ARCH-AUTO-07). Run nothing else.
