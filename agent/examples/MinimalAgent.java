import com.tianmu.agent.core.LoopProtocol;
import com.tianmu.agent.runtime.loop.AgentLoop;

import java.util.List;
import java.util.function.Predicate;

/** A deterministic model and one local tool, driven by EchoFrame's production loop. */
public final class MinimalAgent implements AgentLoop.Host<String, MinimalAgent.Add, MinimalAgent.Sum>,
        AgentLoop.Turn<String, MinimalAgent.Add, MinimalAgent.Sum> {
    record Add(int left, int right) {}
    record Sum(long value) implements LoopProtocol.Result<String> {
        public String terminalAnswer() { return null; }
        public String terminalClarification() { return null; }
    }
    record Decision(LoopProtocol.Action action, Add call, String answer) implements LoopProtocol.Decision<String, Add> {
        public List<Add> additionalCalls() { return List.of(); }
        public String clarification() { return null; }
    }

    private final int left;
    private final int right;
    private Sum observation;
    private String answer;
    private int turns;

    private MinimalAgent(int left, int right) {
        this.left = left;
        this.right = right;
    }

    public static void main(String[] args) {
        if (args.length != 0 && args.length != 2) throw new IllegalArgumentException("Expected two integers");
        var agent = args.length == 0 ? new MinimalAgent(19, 23)
                : new MinimalAgent(Integer.parseInt(args[0]), Integer.parseInt(args[1]));
        new AgentLoop<String, Add, Sum>().run(agent);
        if (agent.turns != 2 || !Long.toString((long) agent.left + agent.right).equals(agent.answer))
            throw new AssertionError("Expected one tool turn followed by the correct answer");
        System.out.println("Answer: " + agent.answer);
    }

    public AgentLoop.TurnBudget begin() { return new AgentLoop.TurnBudget(0, 2); }

    public boolean inTurn(int remaining, Predicate<AgentLoop.Turn<String, Add, Sum>> advance) {
        turns++;
        return advance.test(this);
    }

    public Decision requestModel() {
        if (observation == null) return new Decision(LoopProtocol.Action.TOOL, new Add(left, right), null);
        return new Decision(LoopProtocol.Action.ANSWER, null, Long.toString(observation.value()));
    }

    public boolean executeTools(List<Add> calls, Predicate<List<Sum>> settle) {
        if (observation != null || !calls.equals(List.of(new Add(left, right))))
            throw new AssertionError("Expected a single add call");
        var call = calls.get(0);
        observation = new Sum((long) call.left() + call.right());
        System.out.printf("Tool: add(%d, %d) -> %d%n", call.left(), call.right(), observation.value());
        return settle.test(List.of(observation));
    }

    public boolean settle(AgentLoop.Proposal<String> proposal) {
        if (proposal.answer() == null) return false;
        answer = proposal.answer();
        return true;
    }

    public boolean executeClarification(String question, Predicate<List<Sum>> settle) {
        throw new AssertionError("Unexpected clarification: " + question);
    }

    public void finishAtLimit() { throw new AssertionError("Turn limit reached"); }
}
