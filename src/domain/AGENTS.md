# Domain Layer Guide

## Scope
- Applies to `src/domain/**`.

## Rules
- Keep logic pure and deterministic.
- No Nest decorators, no filesystem/network calls, no logging side effects.
- Expose business rules as functions/services with strong types.

## Checklist
- Does this code represent business policy/decision?
- Can it run in unit tests without mocks for external systems?
