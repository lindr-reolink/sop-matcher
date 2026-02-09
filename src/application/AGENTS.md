# Application Layer Guide

## Scope
- Applies to `src/application/**`.

## Rules
- Orchestrate use-cases and workflows.
- Depend on interfaces (ports), not concrete infrastructure classes.
- Map between interface DTOs and domain/application contracts.

## Checklist
- Is this orchestrating a business flow?
- Is external IO abstracted behind ports?
