---
quick: 55
title: Internal checks workflow and footer link (#145), quick skips the planner for a complete brief (#118)
---

# Quick 55: #145 and #118

1. #145: the checks workflow and its check script come from `AOCyberAI/aoforge-claude` (user decision 2026-12-26: CI stays internal, the OSS side holds releases only). The footer links `AOCyber-OSS/aoforge-claude`.
2. #118: `/aoforge:quick` skips the planner for a complete brief; `--no-plan` forces it, `--full` always plans.
