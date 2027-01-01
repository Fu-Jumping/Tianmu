package com.tianmu.agent.core;

import java.util.List;

/** The loop reads decisions and terminal proposals. The host owns their payloads. */
public final class LoopProtocol {
    private LoopProtocol() {}

    public enum Action { TOOL, ANSWER, CLARIFY }

    public interface Decision<A, C> {
        Action action();
        C call();
        List<C> additionalCalls();
        A answer();
        String clarification();
    }

    public interface Result<A> {
        A terminalAnswer();
        String terminalClarification();
    }
}
