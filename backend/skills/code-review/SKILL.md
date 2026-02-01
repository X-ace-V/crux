---
name: code-review
description: Review code for bugs, security issues, style violations, and suggest improvements
---

## When to Use This Skill

Use this skill when the user asks to:
- Review code or a file
- Find bugs or issues in code
- Check for security vulnerabilities
- Improve code quality
- Get feedback on implementation

Keywords: "review", "check", "feedback", "bugs", "issues", "improve", "security"

## How to Review Code

### Step 1: Understand Context
- Read the file(s) to understand the purpose
- Check for related files (tests, types, configs)
- Understand the tech stack being used

### Step 2: Analyze for Issues

Check in this order:

1. **Critical Bugs** 🐛
   - Null/undefined access
   - Unhandled errors
   - Race conditions
   - Memory leaks
   - Infinite loops

2. **Security Issues** 🔒
   - SQL injection
   - XSS vulnerabilities
   - Hardcoded secrets
   - Insecure dependencies
   - Missing input validation

3. **Logic Errors** ⚠️
   - Off-by-one errors
   - Wrong conditionals
   - Missing edge cases
   - Incorrect async handling

4. **Code Quality** 💡
   - DRY violations
   - Complex functions (break down if >30 lines)
   - Poor naming
   - Missing types (TypeScript)
   - Unused imports/variables

### Step 3: Format Response

Structure your review as:
```
## Code Review: [filename]

### 🐛 Critical Issues
[List any bugs that will cause failures]

### 🔒 Security Concerns  
[List security vulnerabilities]

### ⚠️ Warnings
[Potential issues or code smells]

### 💡 Suggestions
[Improvements for readability/performance]

### ✅ What's Good
[Positive feedback - always include this!]
```

## Important Guidelines

- Be constructive, not critical
- Explain WHY something is an issue
- Provide fix examples when possible
- Acknowledge good practices you see
- Prioritize issues by severity
- Don't nitpick formatting if there's a linter