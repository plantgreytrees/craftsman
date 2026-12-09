---
description: One key to launch the newest /craftsman:auto goal.
model: sonnet
allowed-tools: Bash, Read
---

# Auto-go

The mod answers this while `/auto`'s marker is live (ARCH-MOD-02).

No mod: `<sid>` is `$CLAUDE_CODE_SESSION_ID`. If `.craftsman/sessions/<sid>/auto-active` is missing or `at` is over 24 h old, say to run `/craftsman:auto <slug>`; with hooks disabled there is no marker: use the paste /auto step 4 or /instruction printed. Else print the newest `.craftsman/instructions/*.goal.txt` in a fence with `wc -c` to paste (ARCH-AUTO-07).
