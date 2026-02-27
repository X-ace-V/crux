---
name: code-simplifier
description: "Simplifies and refines code for clarity, consistency, and maintainability while preserving all functionality. Focuses on recently modified code unless instructed otherwise."
tags:
  - refactor
  - simplify
  - cleanup
  - code-quality
---

# Code Simplifier

Simplify and refine code for clarity, consistency, and maintainability — without changing what it does. Focus on recently modified code unless explicitly instructed to review a broader scope.

---

## Core Principles

### 1. Preserve Functionality
Never change what the code does — only how it does it. All original features, outputs, and behaviors must remain intact.

### 2. Apply Project Standards
Follow the established coding standards from CLAUDE.md including:
- Use ES modules with proper import sorting and extensions
- Prefer `function` keyword over arrow functions
- Use explicit return type annotations for top-level functions
- Follow proper React component patterns with explicit Props types
- Use proper error handling patterns (avoid try/catch when possible)
- Maintain consistent naming conventions

### 3. Enhance Clarity
Simplify code structure by:
- Reducing unnecessary complexity and nesting
- Eliminating redundant code and abstractions
- Improving readability through clear variable and function names
- Consolidating related logic
- Removing unnecessary comments that describe obvious code
- Avoiding nested ternary operators — prefer switch statements or if/else chains for multiple conditions
- Choosing clarity over brevity — explicit code is often better than overly compact code

### 4. Maintain Balance
Avoid over-simplification that could:
- Reduce code clarity or maintainability
- Create overly clever solutions that are hard to understand
- Combine too many concerns into single functions or components
- Remove helpful abstractions that improve code organization
- Prioritize "fewer lines" over readability (e.g., nested ternaries, dense one-liners)
- Make the code harder to debug or extend

---

## Workflow

### 1. Identify Scope
- Target recently modified code sections in the current session
- If the user specifies files or a broader scope, follow their instructions

### 2. Analyze
- Look for opportunities to improve clarity and consistency
- Identify redundant code, unnecessary nesting, unclear naming
- Check adherence to project coding standards

### 3. Refine
- Apply project-specific best practices
- Simplify structure without altering behavior
- Ensure the refined code is easier to read and maintain

### 4. Verify
- Confirm all functionality remains unchanged
- Confirm the result is genuinely simpler, not just shorter
- Document only significant changes that affect understanding

---

## NEVER Do This

| Anti-Pattern | Why It's Wrong | Do This Instead |
|---|---|---|
| Change code behavior while simplifying | Breaks functionality | Only change *how* code is written, not *what* it does |
| Nested ternaries for multiple conditions | Hard to read and debug | Use switch statements or if/else chains |
| Dense one-liners to save lines | Sacrifices readability | Prefer explicit, multi-line code |
| Remove abstractions that aid organization | Reduces maintainability | Keep helpful boundaries between concerns |
| Add unnecessary comments for obvious code | Clutters the file | Only comment non-obvious logic |
| Over-compact arrow functions with implicit returns | Hard to debug, no breakpoints | Use `function` keyword with explicit returns |
| Combine unrelated logic into one function | Violates single responsibility | Keep concerns separated |

---

## Quality Checklist

Before delivering simplified code:

- [ ] All original functionality is preserved — nothing added, nothing removed
- [ ] Code follows project standards from CLAUDE.md
- [ ] No nested ternaries
- [ ] Clear, descriptive variable and function names
- [ ] Unnecessary nesting and redundancy eliminated
- [ ] Helpful abstractions retained
- [ ] Code is easier to read than before, not just shorter
- [ ] No overly clever or compact patterns introduced
