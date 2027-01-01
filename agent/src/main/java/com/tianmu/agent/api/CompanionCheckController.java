package com.tianmu.agent.api;

import com.tianmu.agent.application.CompanionCheckService;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.*;
import java.util.*;

@RestController
@Profile("business & deepseek")
@ConditionalOnProperty(name="companion.enabled",havingValue="true")
@RequestMapping("/api/agent/companion/{id}")
public record CompanionCheckController(CompanionCheckService service) {
    @GetMapping("/schedule")
    public Map<String,String> schedule(@PathVariable UUID id,@RequestParam long version,
                                       @RequestHeader("Authorization") String auth) {
        return Map.of("state",service.automatic(id,version,auth,null));
    }

    @PostMapping("/schedule")
    public Map<String,String> schedule(@PathVariable UUID id,@RequestParam long version,
                                       @RequestParam boolean enabled,@RequestHeader("Authorization") String auth) {
        return Map.of("state",service.automatic(id,version,auth,enabled));
    }

    @PostMapping("/inbox")
    public Object inbox(@PathVariable UUID id,@RequestParam long version,@RequestHeader("Authorization") String auth) {
        return service.inbox(id,version,auth);
    }

    @PostMapping("/inbox/{finding}")
    public void respond(@PathVariable UUID id,@PathVariable UUID finding,@RequestParam long version,
                        @RequestParam(required=false) String response,
                        @RequestParam(defaultValue="0") long seen,@RequestHeader("Authorization") String auth) {
        service.respond(id,version,auth,finding,response,seen);
    }

    @PostMapping("/checks")
    public void check(@PathVariable UUID id, @RequestParam long version, @RequestParam UUID request,
                      @RequestHeader("Authorization") String auth) {
        service.check(id,version,request,auth);
    }

    @GetMapping
    public Map<String,Object> summary(@PathVariable UUID id,@RequestParam long version,
                                      @RequestHeader("Authorization") String auth) {
        return service.summary(id,version,auth);
    }

    @PostMapping("/evidence/{finding}")
    public Object evidence(@PathVariable UUID id,@PathVariable UUID finding,
            @RequestParam long version,@RequestHeader("Authorization") String auth) {
        return service.evidence(id,finding,version,auth);
    }
}
