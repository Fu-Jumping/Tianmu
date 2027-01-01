package com.tianmu.agent.runtime.loop;

import com.tianmu.agent.core.AgentException;
import com.tianmu.agent.core.LoopProtocol;
import com.tianmu.agent.core.StopReason;

import java.util.ArrayList;
import java.util.List;
import java.util.function.Predicate;

/** Advances model turns using effects supplied by the host. All committed state belongs to the host. */
public final class AgentLoop<A, C, R extends LoopProtocol.Result<A>> {
    public record TurnBudget(int completed, int maximum) {}

    public record Proposal<A>(A answer, String clarification, StopReason reason) {
        public static <A> Proposal<A> fromTools(List<? extends LoopProtocol.Result<A>> results) {
            A answer = null;
            String clarification = null;
            for (var result : results) {
                if (result.terminalAnswer() == null && result.terminalClarification() == null) continue;
                if (answer != null || clarification != null)
                    throw new AgentException("INVALID_TOOL_RESULT", "A batch cannot race multiple terminal proposals");
                answer = result.terminalAnswer();
                clarification = result.terminalClarification();
            }
            return new Proposal<>(answer, clarification, StopReason.TOOL_DELIVERY);
        }
    }

    public interface Host<A, C, R extends LoopProtocol.Result<A>> {
        /** Settle against committed results. True means the run is waiting or finished. */
        boolean settle(Proposal<A> proposal);
        TurnBudget begin();
        /** Opens a turn and gives the loop one scope for its model request, tools, and settlement. */
        boolean inTurn(int remaining, Predicate<Turn<A, C, R>> advance);
        void finishAtLimit();
    }

    public interface Turn<A, C, R extends LoopProtocol.Result<A>> {
        LoopProtocol.Decision<A, C> requestModel();
        /** Settles the admitted results in call order after the whole batch finishes. */
        boolean executeTools(List<C> calls, Predicate<List<R>> settle);
        boolean executeClarification(String question, Predicate<List<R>> settle);
    }

    public void run(Host<A, C, R> host) {
        if (host.settle(new Proposal<>(null, null, StopReason.ANSWER))) return;

        TurnBudget budget = host.begin();
        for (int step = budget.completed(); step < budget.maximum(); step++) {
            if (host.inTurn(budget.maximum() - step, turn -> advance(host, turn))) return;
        }
        host.finishAtLimit();
    }

    private boolean advance(Host<A, C, R> host, Turn<A, C, R> turn) {
        var decision = turn.requestModel();
        var action = decision == null ? null : decision.action();
        if (action == null)
            throw new AgentException("INVALID_DECISION", "Missing model decision");
        return switch (action) {
            case ANSWER -> host.settle(new Proposal<>(decision.answer(), null, StopReason.ANSWER));
            case CLARIFY -> turn.executeClarification(decision.clarification(), results -> settleTools(host, results));
            case TOOL -> {
                if (decision.call() == null) throw new AgentException("INVALID_DECISION", "Missing tool call");
                var calls = new ArrayList<C>();
                calls.add(decision.call());
                calls.addAll(decision.additionalCalls());
                yield turn.executeTools(List.copyOf(calls), results -> settleTools(host, results));
            }
        };
    }

    private boolean settleTools(Host<A, C, R> host, List<R> results) {
        return !results.isEmpty() && host.settle(Proposal.fromTools(results));
    }
}
