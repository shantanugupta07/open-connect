package com.openconnect.backend.push.web;

import com.openconnect.backend.auth.domain.AuthenticatedUser;
import com.openconnect.backend.push.dto.PushTokenRequests.RegisterPushTokenRequest;
import com.openconnect.backend.push.dto.PushTokenRequests.UnregisterPushTokenRequest;
import com.openconnect.backend.push.service.PushTokenService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/push-tokens")
@RequiredArgsConstructor
public class PushTokenController {

    private final PushTokenService pushTokenService;

    @PostMapping
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void register(
            @AuthenticationPrincipal AuthenticatedUser user,
            @Valid @RequestBody RegisterPushTokenRequest request
    ) {
        pushTokenService.registerToken(
                user.id(),
                request.platform(),
                request.tokenType(),
                request.token(),
                request.deviceInfo()
        );
    }

    @DeleteMapping
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void unregister(
            @AuthenticationPrincipal AuthenticatedUser user,
            @Valid @RequestBody UnregisterPushTokenRequest request
    ) {
        pushTokenService.unregisterToken(user.id(), request.token());
    }
}
