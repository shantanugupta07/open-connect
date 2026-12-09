package com.openconnect.backend.auth;

import com.openconnect.backend.auth.AuthDtos.AuthResponse;
import com.openconnect.backend.auth.AuthDtos.ChangePasswordRequest;
import com.openconnect.backend.auth.AuthDtos.LoginRequest;
import com.openconnect.backend.auth.AuthDtos.LogoutRequest;
import com.openconnect.backend.auth.AuthDtos.RefreshRequest;
import com.openconnect.backend.auth.AuthDtos.RegisterRequest;
import com.openconnect.backend.auth.AuthDtos.UserResponse;
import com.openconnect.backend.auth.AuthDtos.WsTicketResponse;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/auth")
public class AuthController {

    private final AuthService authService;
    private final WsTicketService wsTicketService;

    public AuthController(AuthService authService, WsTicketService wsTicketService) {
        this.authService = authService;
        this.wsTicketService = wsTicketService;
    }

    @PostMapping("/register")
    @ResponseStatus(HttpStatus.CREATED)
    public AuthResponse register(@Valid @RequestBody RegisterRequest request) {
        return authService.register(request);
    }

    @PostMapping("/login")
    public AuthResponse login(@Valid @RequestBody LoginRequest request) {
        return authService.login(request);
    }

    @PostMapping("/refresh")
    public AuthResponse refresh(@Valid @RequestBody RefreshRequest request) {
        return authService.refresh(request);
    }

    @PostMapping("/logout")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void logout(@Valid @RequestBody LogoutRequest request) {
        authService.logout(request.refreshToken());
    }

    @PostMapping("/ws-ticket")
    public WsTicketResponse issueWsTicket(@AuthenticationPrincipal AuthenticatedUser user) {
        String ticket = wsTicketService.issueTicket(user.id());
        return new WsTicketResponse(ticket, wsTicketService.getTicketTtlSeconds());
    }

    @PostMapping("/password")
    public AuthResponse changePassword(
            @AuthenticationPrincipal AuthenticatedUser user,
            @Valid @RequestBody ChangePasswordRequest request
    ) {
        return authService.changePassword(user.id(), request);
    }

    @GetMapping("/me")
    public UserResponse me(@AuthenticationPrincipal AuthenticatedUser user) {
        return authService.getCurrentUser(user.id());
    }
}
