package com.tianmu.agent.application;

import com.fasterxml.jackson.databind.*;
import com.tianmu.agent.access.IdentityPort;
import com.tianmu.agent.adapters.business.BusinessProperties;
import com.tianmu.agent.adapters.storage.MysqlCompanionChecks;
import com.tianmu.agent.adapters.storage.MysqlCompanionInbox;
import java.time.Clock;
import com.tianmu.agent.adapters.storage.MysqlCompanionSchedule;
import com.tianmu.agent.adapters.storage.MysqlCompanionSchedule.Goal;
import com.tianmu.agent.adapters.storage.MysqlCompanionSchedule.Lease;
import com.tianmu.agent.core.AgentException;
import com.tianmu.agent.core.FeedbackAnalysis.Source;
import com.tianmu.agent.model.deepseek.*;
import com.tianmu.agent.runtime.control.*;
import com.zaxxer.hikari.HikariDataSource;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;
import java.io.IOException;
import java.net.URI;
import java.net.http.*;
import java.time.*;
import java.util.*;

@Service
@Profile("business & deepseek")
@ConditionalOnProperty(name="companion.enabled",havingValue="true")
public final class CompanionCheckService {
    private final IdentityPort identity;
    private final MysqlCompanionSchedule schedule;
    @Value("${companion.background.enabled:false}")
    private boolean backgroundEnabled;
    @Value("${companion.inbox.enabled:false}")
    private boolean inboxEnabled;
    private final HikariDataSource db;
    private final BusinessProperties business;
    private final DeepSeekCompanionModel model;
    private final String token;
    private final ObjectMapper json;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();

    public CompanionCheckService(IdentityPort identity, HikariDataSource db, BusinessProperties business,
            DeepSeekProperties provider, DeepSeekClient client, ObjectMapper json,
            @Value("${companion.read-token:}") String token) {
        if (token.isBlank() || token.length()<32 || !Set.of("https://api.deepseek.com","https://api.deepseek.com/",
                "https://api.deepseek.com/v1","https://api.deepseek.com/v1/").contains(provider.baseUrl().toString()))
            throw new IllegalArgumentException("Companion requires a read token and approved DeepSeek endpoint");
        this.identity = identity;
        this.db = db;
        schedule = new MysqlCompanionSchedule(db);
        this.business = business;
        this.json = json;
        this.token = token;
        model = new DeepSeekCompanionModel(client,provider.analysisModel());
    }

    public void check(UUID id, long version, UUID request,
                      String auth) {
        open(authorize(id,version,auth),auth).run(request,version,model,control(new CancellationToken()));
    }

    private CallControl control(CancellationToken cancellation) {
        return new CallControl(Instant.now().plusSeconds(60),cancellation,new ModelBudget(36864,1024),()->{});
    }

    public String automatic(UUID id,long version,String auth,Boolean enabled) {
        Goal goal = authorize(id,version,auth);
        if (enabled!=null) {
            if (enabled && !backgroundEnabled) throw unavailable();
            schedule.set(goal,enabled);
        }
        var state = schedule.state(goal);
        if (!backgroundEnabled) return state==MysqlCompanionSchedule.State.OFF ? "DISABLED" : "SUSPENDED";
        return state.name();
    }

    public void poll(CancellationToken cancellation) {
        if (!backgroundEnabled) return;
        cancellation.checkpoint();
        schedule.enqueue();
        cancellation.checkpoint();
        schedule.claim().ifPresent(job -> runScheduled(job,cancellation));
    }

    void runScheduled(Lease job,CancellationToken cancellation) {
        Goal goal = job.goal();
        var reader = new MysqlCompanionChecks.Reader() {
            public boolean background() { return true; }
            public void fence() {
                cancellation.checkpoint();
                schedule.renew(job);
            }
            public void verify() {
                // A page beyond the largest possible ID checks the live grant without exporting text.
                page(Source.COMMENT,Long.MAX_VALUE);
            }
            public List<MysqlCompanionChecks.Row> page(Source source,long after) {
                fence();
                return read(goal,source,after);
            }
            public void complete() {
                if (inboxEnabled) new MysqlCompanionInbox(db,goal,this,Clock.systemUTC()).refresh();
                schedule.complete(job);
            }
        };
        try {
            new MysqlCompanionChecks(db,goal.owner(),goal.id(),goal.video(),reader)
                    .run(job.request(),goal.version(),model,control(cancellation));
        } catch (RuntimeException ex) {
            try {
                schedule.retry(job,ex instanceof MysqlCompanionChecks.Busy || cancellation.cancelled());
            } catch (ConcurrentModificationException lost) {
                // A replacement lease or an explicit stop already owns the outcome.
            }
            throw ex;
        }
    }

    public Map<String,Object> summary(UUID id,long version,
                                      String auth) {
        var goal = authorize(id,version,auth);
        var checks = open(goal,auth);
        return Map.of("inboxEnabled",inboxEnabled,"findings",checks.findings(),"activity",checks.activity(),
                "automaticPaused",backgroundEnabled && schedule.state(goal)==MysqlCompanionSchedule.State.PAUSED);
    }

    public Object evidence(UUID id,UUID finding,
            long version,String auth) {
        return open(authorize(id,version,auth),auth).detail(finding);
    }

    private Goal authorize(UUID id,long version,String auth) {
        if (!auth.startsWith("Bearer ")) throw new AgentException("UNAUTHORIZED","Login required");
        var owner = identity.authenticate(auth.substring(7));
        long video = grantedVideo(auth,id,version);
        return new Goal(id,version,video,owner.tenantId(),owner.userId());
    }

    private MysqlCompanionChecks open(Goal goal,String auth) {
        return new MysqlCompanionChecks(db,goal.owner(),goal.id(),goal.video(),reader(goal,auth));
    }

    public Object inbox(UUID id,long version,String auth) {
        return openInbox(id,version,auth).refresh();
    }

    public void respond(UUID id,long version,String auth,UUID finding,String response,long seen) {
        openInbox(id,version,auth).respond(finding,response==null ? null : MysqlCompanionInbox.Response.valueOf(response),seen);
    }

    private MysqlCompanionInbox openInbox(UUID id,long version,String auth) {
        if (!inboxEnabled) throw unavailable();
        var goal = authorize(id,version,auth);
        return new MysqlCompanionInbox(db,goal,reader(goal,auth),Clock.systemUTC());
    }

    private MysqlCompanionChecks.Reader reader(Goal goal,String auth) {
        return new MysqlCompanionChecks.Reader() {
            public void verify() {
                if (grantedVideo(auth,goal.id(),goal.version())!=goal.video()) throw unavailable();
            }
            public List<MysqlCompanionChecks.Row> page(Source source,long after) {
                return read(goal,source,after);
            }
        };
    }

    private List<MysqlCompanionChecks.Row> read(Goal goal, Source source,long after) {
        var data = call("/internal/agent/companion/page",null,
                Map.of("id",goal.id(),"version",goal.version(),"source",source,"after",after));
        if (!data.isArray()) throw unavailable();
        return List.of(json.convertValue(data,MysqlCompanionChecks.Row[].class));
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
