package com.tianmu.agent.video;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.tianmu.agent.core.VideoContent;
import java.util.List;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class ScreenTextEvidenceTest {
    @Test void keepsAnchoredVisibleFieldsAndDropsUnapprovedParameters() throws Exception {
        var json = new ObjectMapper();
        var source = new VideoContent.Source(31L, "a".repeat(64), 8_000L);
        var media = new VideoContent.Media(source, 1_000L, 5_000L,
                List.of(new VideoContent.Frame(2_000L, "jpeg"), new VideoContent.Frame(3_000L, "jpeg")), "");
        var input = json.readTree("""
                {
                  "summary": "模型推断的未知参数",
                  "moments": [
                    {"atMs":2000,"heading":"影片设置","status":"ON","subtitle":"大约需要3分钟",
                     "observation":"凭空补的选项为 5000"},
                    {"atMs":3000,"heading":"24.3 kHz","warning":"请关机！","subtitle":"500Mbps","gain":"20"},
                    {"atMs":4000,"heading":"未采样的标题"}
                  ]
                }
                """);
        var result = ScreenTextEvidence.normalize(json, media, input);
        assertEquals(2, result.path("moments").size());
        assertEquals("标题 · 影片设置\n状态 · ON\n画面字幕 · 大约需要3分钟",
                result.path("moments").get(0).path("observation").asText());
        assertEquals("警告 · 请关机！", result.path("moments").get(1).path("observation").asText());
        assertFalse(result.toString().contains("500"));
        assertFalse(result.toString().contains("未采样"));
        assertFalse(result.toString().contains("推断"));
    }

    @Test void distinguishesHighlightedLabelsFromValuesAndDoesNotGuessUnclearText() throws Exception {
        assertTrue(ScreenTextEvidence.PROMPT.contains("高亮选中行"));
        assertTrue(ScreenTextEvidence.PROMPT.contains("逐字核对"));
        var json=new ObjectMapper();
        var media=new VideoContent.Media(new VideoContent.Source(2,"a".repeat(64),5000),0,5000,
                List.of(new VideoContent.Frame(300,"jpeg"),new VideoContent.Frame(700,"jpeg")),"");
        var result=ScreenTextEvidence.normalize(json,media,json.readTree("""
                {"moments":[{"atMs":300,"heading":"显示模式","status":"1080P"},
                            {"atMs":700,"heading":null},{"atMs":800,"heading":"其他设置"}]}
                """));
        assertEquals(1,result.path("moments").size());
        assertEquals("标题 · 显示模式",result.path("moments").get(0).path("observation").asText());
    }
}
