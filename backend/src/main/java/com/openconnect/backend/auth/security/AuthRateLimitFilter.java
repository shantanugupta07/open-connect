package com.openconnect.backend.auth.security;

import com.openconnect.backend.common.ratelimit.RateLimitResult;
import com.openconnect.backend.common.ratelimit.RateLimitRule;
import com.openconnect.backend.common.ratelimit.RateLimiterService;
import com.openconnect.backend.common.util.ClientIpResolver;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.time.Duration;
import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Protects sensitive auth endpoints against brute-force password guessing,
 * credential stuffing, and mass account registration.
 */
@Component
@RequiredArgsConstructor
public class AuthRateLimitFilter extends OncePerRequestFilter {

    private static final Logger log = LoggerFactory.getLogger(AuthRateLimitFilter.class);

    public static final RateLimitRule LOGIN_RULE = new RateLimitRule(10, 10, Duration.ofMinutes(1));
    public static final RateLimitRule REGISTER_RULE = new RateLimitRule(5, 5, Duration.ofMinutes(10));
    public static final RateLimitRule REFRESH_RULE = new RateLimitRule(30, 30, Duration.ofMinutes(1));
    public static final RateLimitRule PASSWORD_RULE = new RateLimitRule(5, 5, Duration.ofMinutes(15));

    private final RateLimiterService rateLimiter;

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain
    ) throws ServletException, IOException {
        if (!"POST".equalsIgnoreCase(request.getMethod())) {
            filterChain.doFilter(request, response);
            return;
        }

        String path = request.getRequestURI();
        String scope;
        RateLimitRule rule;

        if ("/api/v1/auth/login".equals(path)) {
            scope = "http:login";
            rule = LOGIN_RULE;
        } else if ("/api/v1/auth/register".equals(path)) {
            scope = "http:register";
            rule = REGISTER_RULE;
        } else if ("/api/v1/auth/refresh".equals(path)) {
            scope = "http:refresh";
            rule = REFRESH_RULE;
        } else if ("/api/v1/auth/password".equals(path)) {
            scope = "http:password";
            rule = PASSWORD_RULE;
        } else {
            filterChain.doFilter(request, response);
            return;
        }

        String clientIp = ClientIpResolver.resolve(request);
        RateLimitResult result = rateLimiter.tryConsume(scope, clientIp, rule);
        response.setHeader("X-RateLimit-Remaining", String.valueOf(result.remainingTokens()));

        if (!result.allowed()) {
            long retryAfter = result.retryAfterSeconds();
            log.warn("[RATE_LIMIT] HTTP blocked scope={} ip={} retryAfter={}s", scope, clientIp, retryAfter);
            response.setStatus(HttpStatus.TOO_MANY_REQUESTS.value());
            response.setHeader("Retry-After", String.valueOf(retryAfter));
            response.setContentType(MediaType.APPLICATION_JSON_VALUE);
            response.getWriter().write(
                    "{\"code\":\"RATE_LIMITED\",\"detail\":\"Too many requests. Please try again in "
                            + retryAfter + " seconds.\",\"retryAfterSeconds\":" + retryAfter + "}"
            );
            return;
        }

        filterChain.doFilter(request, response);
    }
}
