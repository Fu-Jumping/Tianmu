package com.tianmu.agent.model;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import org.junit.jupiter.api.Test;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;

class ToolResultProjectorTest {
    ObjectMapper json=new ObjectMapper();
    ArrayNode results(){var all=json.createArrayNode();for(int i=0;i<6;i++)all.add(json.valueToTree(Map.of("tool","analyze_comments","evidenceId","ev_"+i,"data",Map.of("total",123,"content","大段工具原文".repeat(2000)))));return all;}
    @Test void onlyCompactsOlderOwnedEvidenceAndKeepsRecentResults(){var original=results();var copy=original.deepCopy();assertEquals(2,new ToolResultProjector(json).compact(copy,true));assertEquals(123,copy.get(0).path("data").path("facts").path("total").asInt());assertEquals("ev_0",copy.get(0).path("data").path("readback").path("arguments").path("result_id").asText());assertFalse(copy.get(0).path("data").path("complete").asBoolean());assertEquals(original.get(5),copy.get(5));assertTrue(original.get(0).path("data").has("content"));}
    @Test void legacyReadbackMustNotHideGapsOrSecondaryEvidence(){
        for(String field:List.of("complete","materials","additionalEvidenceIds","batch_validation","projection")){
            var rows=results();
            var row=(ObjectNode)rows.get(0);
            var data=(ObjectNode)row.get("data");
            switch(field){
                case "complete" -> data.put(field,false);
                case "additionalEvidenceIds" -> row.putArray(field).add("ev_other");
                case "projection" -> data.put(field,"EVIDENCE_REFERENCE_V1");
                default -> data.putObject(field);
            }
            var before=row.deepCopy();
            assertEquals(1,new ToolResultProjector(json).compact(rows,true),field);
            assertEquals(before,row,field);
        }
    }
    @Test void cannotExternalizeWithoutReadbackOrForErrors(){var values=results();assertEquals(0,new ToolResultProjector(json).compact(values,false));((ObjectNode)values.get(0).path("data")).put("error_code","INVALID_ARGUMENTS");((ObjectNode)values.get(1)).remove("evidenceId");assertEquals(0,new ToolResultProjector(json).compact(values,true));}
    @Test void referenceMustSaveBytesEvenWhenAllChineseFieldsAreKept() throws Exception {
        var rows=results();
        var data=((ObjectNode)rows.get(0)).putObject("data");
        for(int i=0;i<12;i++) data.put("段落"+i,"弹".repeat(120));
        assertTrue(json.writeValueAsBytes(data).length>4096);
        var before=data.deepCopy();
        var projector=new ToolResultProjector(json);
        assertEquals(1,projector.compact(rows,true));
        assertEquals(before,rows.get(0).get("data"));
        assertEquals("EVIDENCE_REFERENCE_V1",rows.get(1).at("/data/projection").asText());
        assertEquals(0,projector.compact(rows,true));
    }
}
