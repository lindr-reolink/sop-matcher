```mermaid
sequenceDiagram
    autonumber
    actor U as "用户"
    participant V2 as "ChatV2Controller (/v2/chat/sessions/:sessionId/turns)"
    participant UC as "HandleTurnUseCase"
    participant SR as "SessionRepository"
    participant OB as "ObservabilityPort"
    participant WF as "SopTurnWorkflowEngine (classic)"
    participant IC as "InputClassifierPolicy"
    participant KR as "KnowledgeRepository"
    participant DP as "DecisionPolicy"
    participant MD as "MissDetectionPolicy"
    participant AR as "MatchAuditRepository (File NDJSON)"

    U->>V2: POST turn(message, workflowMode=classic)
    V2->>UC: execute(command)

    UC->>SR: get(sessionId)
    SR-->>UC: previousState | initialState

    UC->>OB: startTrace(...)
    OB-->>UC: trace, traceId

    UC->>WF: invoke(state)

    Note over WF: classic workflow（当前实现态）

    WF->>WF: appendUserMessage
    WF->>WF: resolvePendingScenario（若存在 pendingQuestion）
    WF->>IC: classifyClassicInput(...)
    IC-->>WF: inputClass(A/B/C) + reasonCodes

    WF->>WF: inferCoreIntent / goalHint（现有流程）
    WF->>KR: get knowledge / mappings / scenarios
    KR-->>WF: knowledge snapshot
    WF->>WF: rank goals / rank sops
    WF->>DP: decideNextAction(...)
    DP-->>WF: action + confidence + reasonCode(s)

    alt "clarify 且未超预算"
        WF->>WF: pendingQuestion / clarifyRoundsUsed++
    else "clarify 超预算"
        WF->>WF: fallback + reasonCode=BUDGET_EXHAUSTED
    else "finalize / fallback"
        WF->>WF: finalizeRecommendation 或 fallback reply
    end

    WF-->>UC: SopWorkflowState(result)

    UC->>SR: set(sessionId, stripTransientState(result))
    UC->>OB: endTrace(...)
    UC->>OB: flush()

    UC->>MD: detectMissCandidate(action, reasonCodes, clarifyRounds)
    MD-->>UC: missCandidate + missReasonCodes

    UC->>AR: append(match audit event)
    AR-->>UC: eventId

    UC-->>V2: TurnResult(decision/routing/audit)
    V2-->>U: reply + decision + routing + audit

```