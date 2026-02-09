# Infrastructure Layer Guide

## Scope
- Applies to `src/infrastructure/**`.

## Rules
- Implement adapters for application ports.
- Handle IO (LLM API, filesystem persistence, observability clients).
- Keep mapping logic explicit between external payloads and internal contracts.

## Checklist
- Is this code tied to a concrete technology/vendor?
- Does it avoid embedding core business policy?
