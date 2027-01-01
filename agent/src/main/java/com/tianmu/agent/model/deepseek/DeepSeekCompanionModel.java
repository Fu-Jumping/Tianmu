package com.tianmu.agent.model.deepseek;

import com.fasterxml.jackson.databind.JsonNode;
import com.tianmu.agent.feedback.CompanionClassifier;
import com.tianmu.agent.runtime.control.CallControl;
import java.util.Map;

public record DeepSeekCompanionModel(DeepSeekClient client, String name) implements CompanionClassifier.Model {
    @Override public JsonNode infer(String instruction, Map<String,?> input, CallControl control) {
        return client.completeStructuredOnce(name, client.messages(instruction, input, control), 1024, 32768, control);
    }
}
