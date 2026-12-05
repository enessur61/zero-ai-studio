---
name: systematic-debugging
description: Scoped root-cause investigation before a ZERO development repair
---

# Systematic Debugging (reviewed ZERO excerpt)

Adapted from [obra/superpowers](https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/systematic-debugging/SKILL.md), revision 22f0b463e7a5e579904dd6211a520321035526f7, original blob 62fc752aaef59a8bbed5d305f4cadc60f8ae07ed. Copyright (c) 2025 Jesse Vincent; MIT license: [superpowers-MIT.txt](../../../licenses/superpowers-MIT.txt).

ZERO modification: retain selected diagnostic phases, omit external shell/logging examples and cross-skill references. Use redacted local evidence only. Existing AGENTS.md, project permissions, bounded recovery and verification gates take precedence. No raw environment/secret logging or unauthorized external operations.

**Core principle:** ALWAYS find root cause before attempting fixes. Symptom fixes are failure.

### Phase 1: Root Cause Investigation

**BEFORE attempting ANY fix:**

1. **Read Error Messages Carefully**
   - Don't skip past errors or warnings
   - They often contain the exact solution
   - Read stack traces completely
   - Note line numbers, file paths, error codes

2. **Reproduce Consistently**
   - Can you trigger it reliably?
   - What are the exact steps?
   - Does it happen every time?
   - If not reproducible → gather more data, don't guess

3. **Check Recent Changes**
   - What changed that could cause this?
   - Git diff, recent commits
   - New dependencies, config changes
   - Environmental differences

4. **Trace Data Flow**

   **Quick version:**
   - Where does bad value originate?
   - What called this with bad value?
   - Keep tracing up until you find the source
   - Fix at source, not at symptom

### Phase 2: Pattern Analysis

**Find the pattern before fixing:**

1. **Find Working Examples**
   - Locate similar working code in same codebase
   - What works that's similar to what's broken?

2. **Compare Against References**
   - If implementing pattern, read reference implementation COMPLETELY
   - Don't skim - read every line
   - Understand the pattern fully before applying

3. **Identify Differences**
   - What's different between working and broken?
   - List every difference, however small
   - Don't assume "that can't matter"

4. **Understand Dependencies**
   - What other components does this need?
   - What settings, config, environment?
   - What assumptions does it make?

### Phase 3: Hypothesis and Testing

**Scientific method:**

1. **Form Single Hypothesis**
   - State clearly: "I think X is the root cause because Y"
   - Write it down
   - Be specific, not vague

2. **Test Minimally**
   - Make the SMALLEST possible change to test hypothesis
   - One variable at a time
   - Don't fix multiple things at once

3. **Verify Before Continuing**
   - Did it work? Yes → ZERO integration
   - Didn't work? Form NEW hypothesis
   - DON'T add more fixes on top


### ZERO integration

Use the existing test, replay, recovery and review mechanisms for the smallest relevant reproducible regression. Keep the original root cause and actual red/green outcomes in ZERO_PROGRESS.md; do not loop beyond the existing repair limits. Read the local verification-before-completion skill only when needed at the acceptance boundary.
