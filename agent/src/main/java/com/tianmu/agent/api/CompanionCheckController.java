package com.tianmu.agent.api;

import com.fasterxml.jackson.databind.*;
import com.tianmu.agent.access.IdentityPort;
import com.tianmu.agent.adapters.business.BusinessProperties;
import com.tianmu.agent.adapters.storage.MysqlCompanionChecks;
import com.tianmu.agent.core.AgentException;
import com.tianmu.agent.core.AgentTypes.AccessScope;
import com.tianmu.agent.core.FeedbackAnalysis.Source;
import com.tianmu.agent.model.deepseek.*;
import com.tianmu.agent.runtime.control.*;
import com.zaxxer.hikari.HikariDataSource;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.*;
import java.io.IOException;
import java.net.URI;
import java.net.http.*;
import java.time.*;
import java.util.*;

@RestController
@Profile("business & deepseek")
@ConditionalOnProperty(name="companion.enabled",havingValue="true")
@RequestMapping("/api/agent/companion/{id}")
public final class CompanionCheckController {
    private final IdentityPort identity;
    private final HikariDataSource db;
    private final BusinessProperties business;
    private final DeepSeekCompanionModel model;
    private final String token;
    private final ObjectMapper json;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();

    public CompanionCheckController(IdentityPort identity, HikariDataSource db, BusinessProperties business,
            DeepSeekProperties provider, DeepSeekClient client, ObjectMapper json,
            @Value("${companion.read-token:}") String token) {
        if (token.isBlank() || token.length()<32 || !Set.of("https://api.deepseek.com","https://api.deepseek.com/",
                "https://api.deepseek.com/v1","https://api.deepseek.com/v1/").contains(provider.baseUrl().toString()))
            throw new IllegalArgumentException("Companion requires a read token and approved DeepSeek endpoint");
        this.identity = identity;
        this.db = db;
        this.business = business;
        this.json = json;
        this.token = token;
        model = new DeepSeekCompanionModel(client,provider.analysisModel());
    }

    @PostMapping("/checks")
    public void check(@PathVariable UUID id, @RequestParam long version, @RequestParam UUID request,
                      @RequestHeader("Authorization") String auth) {
        open(id,version,auth).run(request,version,model,new CallControl(Instant.now().plusSeconds(60),
                new CancellationToken(),new ModelBudget(36864,1024),()->{}));
    }

    @GetMapping
    public Map<String,Object> summary(@PathVariable UUID id,@RequestParam long version,
                                      @RequestHeader("Authorization") String auth) {
        var checks = open(id,version,auth);
        return Map.of("findings",checks.findings(),"activity",checks.activity());
    }

    @PostMapping("/evidence/{finding}")
    public MysqlCompanionChecks.Detail evidence(@PathVariable UUID id,@PathVariable UUID finding,
            @RequestParam long version,@RequestHeader("Authorization") String auth) {
        return open(id,version,auth).detail(finding);
    }

    private MysqlCompanionChecks open(UUID id,long version,String auth) {
        if (!auth.startsWith("Bearer ")) throw new AgentException("UNAUTHORIZED","Login required");
        var owner = identity.authenticate(auth.substring(7));
        long video = grantedVideo(auth,id,version);
        return new MysqlCompanionChecks(db,new AccessScope(owner.tenantId(),owner.userId(),Set.of(video)),id,video,
                new MysqlCompanionChecks.Reader() {
                    public void verify() {
                        if (grantedVideo(auth,id,version)!=video) throw unavailable();
                    }
                    public List<MysqlCompanionChecks.Row> page(Source source,long after) {
                        var data = call("/internal/agent/companion/page",null,
                                Map.of("id",id,"version",version,"source",source,"after",after));
                        if (!data.isArray()) throw unavailable();
                        return List.of(json.convertValue(data,MysqlCompanionChecks.Row[].class));
                    }
                });
    }

    private long grantedVideo(String auth, UUID id,long version) {
        var goals = call("/creator/companion",auth,null);
        for (var goal : goals)
            if (id.toString().equals(goal.path("id").asText()) && version==goal.path("version").asLong()
                    && "ACTIVE".equals(goal.path("state").asText()) && goal.path("video").asLong()>0)
                return goal.get("video").asLong();
        throw unavailable();
    }

    private JsonNode call(String path,String auth,Map<String,?> body) {
        try {
            var request = HttpRequest.newBuilder(URI.create(business.baseUrl().toString().replaceAll("/+$","")+path))
                    .timeout(Duration.ofMillis(business.timeoutMillis()));
            if (body==null) request.header("Authorization",auth).GET();
            else request.header("X-Companion-Token",token).header("Content-Type","application/json")
                    .POST(HttpRequest.BodyPublishers.ofByteArray(json.writeValueAsBytes(body)));
            var response = http.send(request.build(),HttpResponse.BodyHandlers.ofByteArray());
            if (response.statusCode()!=200) throw unavailable();
            return json.readTree(response.body());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw unavailable();
        } catch (IOException e) { throw unavailable(); }
    }

    private static AgentException unavailable() {
        return new AgentException("BUSINESS_UNAVAILABLE","Cannot verify companion goal or read feedback");
    }
}
