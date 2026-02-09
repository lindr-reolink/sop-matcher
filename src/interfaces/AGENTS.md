# Interfaces Layer Guide

## Scope
- Applies to `src/interfaces/**`.

## Rules
- Define transport contracts (DTOs/controllers) only.
- Delegate all business work to application use cases.
- Keep backward compatibility mappings explicit (v1 mapper).

## Checklist
- Is this transport-specific and stateless?
- Is request validation handled at DTO layer?
