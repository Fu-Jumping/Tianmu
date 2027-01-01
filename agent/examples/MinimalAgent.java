import com.tianmu.agent.core.AgentTypes.Decision;
import com.tianmu.agent.core.AgentTypes.ToolCall;
import com.tianmu.agent.core.AgentTypes.ToolResult;
import com.tianmu.agent.runtime.loop.AgentLoop;

import java.util.List;
import java.util.Map;
import java.util.function.Predicate;

/** A deterministic model and one local tool, driven by EchoFrame's production loop. */
public final class MinimalAgent implements AgentLoop.Host, AgentLoop.Turn {
    private final int left;
    private final int right;
    private ToolResult observation;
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
        new AgentLoop().run(agent);
        if (agent.turns != 2 || !Long.toString((long) agent.left + agent.right).equals(agent.answer))
            throw new AssertionError("Expected one tool turn followed by the correct answer");
        System.out.println("Answer: " + agent.answer);
    }

    public AgentLoop.TurnBudget begin() { return new AgentLoop.TurnBudget(0, 2); }

    public boolean inTurn(int remaining, Predicate<AgentLoop.Turn> advance) {
        turns++;
        return advance.test(this);
    }

    public Decision requestModel() {
        if (observation == null) return Decision.tool("add", Map.of("a", left, "b", right));
        return Decision.answer(observation.data().get("sum").toString(), List.of());
    }

    public boolean executeTools(List<ToolCall> calls, Predicate<List<ToolResult>> settle) {
        if (observation != null || calls.size() != 1 || !"add".equals(calls.get(0).name()))
            throw new AssertionError("Expected a single add call");
        var args = calls.get(0).arguments();
        long a = (Integer) args.get("a");
        long b = (Integer) args.get("b");
        observation = new ToolResult("add", Map.of("sum", a + b), null);
        System.out.printf("Tool: add(%d, %d) -> %d%n", a, b, a + b);
        return settle.test(List.of(observation));
    }

    public boolean settle(AgentLoop.Proposal proposal) {
        if (proposal.answer() == null) return false;
        answer = proposal.answer().text();
        return true;
    }

    public boolean executeClarification(String question, Predicate<List<ToolResult>> settle) {
        throw new AssertionError("Unexpected clarification: " + question);
    }

    public void finishAtLimit() { throw new AssertionError("Turn limit reached"); }
}
