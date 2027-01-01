package com.tianmu.agent.adapters.storage;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class MysqlCompanionFollowupTest {
    private final ObjectMapper json = new ObjectMapper();

    @Test void mapsUnorderedIdsAcrossBothWindows() throws Exception {
        assertEquals("101011"+"0".repeat(14)+"1"+"0".repeat(19),
                MysqlCompanionFollowup.matchMask(json.readTree("{\"ids\":[21,1,6,5,3]}"),40));
        assertEquals("000",MysqlCompanionFollowup.matchMask(json.readTree("{\"ids\":[]}"),3));
    }

    @Test void rejectsInvalidEvidenceInsteadOfCountingIt() {
        for (String ids : new String[]{"[0]","[4]","[2,2]","[1.2]","[\"1\"]","null","[4294967297]","[],\"extra\":[]"})
            assertThrows(IllegalArgumentException.class, () ->
                    MysqlCompanionFollowup.matchMask(json.readTree("{\"ids\":"+ids+"}"),3),ids);
    }
}
