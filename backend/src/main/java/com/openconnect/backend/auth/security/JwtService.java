package com.openconnect.backend.auth.security;

import com.auth0.jwt.JWT;
import com.auth0.jwt.JWTVerifier;
import com.auth0.jwt.algorithms.Algorithm;
import com.auth0.jwt.exceptions.JWTVerificationException;
import com.auth0.jwt.interfaces.DecodedJWT;
import com.openconnect.backend.auth.domain.AuthenticatedUser;
import com.openconnect.backend.auth.domain.User;
import com.openconnect.backend.config.AppProperties;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Service;

@Service
public class JwtService {

    private final Algorithm algorithm;
    private final JWTVerifier verifier;
    private final String issuer;
    private final long accessTokenTtlMinutes;

    public JwtService(AppProperties properties) {
        AppProperties.Jwt jwt = properties.jwt();
        this.algorithm = Algorithm.HMAC256(jwt.secret());
        this.issuer = jwt.issuer();
        this.accessTokenTtlMinutes = jwt.accessTokenTtlMinutes();
        this.verifier = JWT.require(algorithm)
                .withIssuer(issuer)
                .build();
    }

    public String generateAccessToken(User user) {
        Instant now = Instant.now();
        Instant expiresAt = now.plus(accessTokenTtlMinutes, ChronoUnit.MINUTES);
        return JWT.create()
                .withIssuer(issuer)
                .withSubject(user.getId().toString())
                .withClaim("username", user.getUsername())
                .withIssuedAt(now)
                .withExpiresAt(expiresAt)
                .sign(algorithm);
    }

    public long getAccessTokenTtlSeconds() {
        return accessTokenTtlMinutes * 60;
    }

    public Optional<AuthenticatedUser> verifyAccessToken(String token) {
        try {
            DecodedJWT decoded = verifier.verify(token);
            UUID userId = UUID.fromString(decoded.getSubject());
            String username = decoded.getClaim("username").asString();
            if (username == null) {
                return Optional.empty();
            }
            return Optional.of(new AuthenticatedUser(userId, username));
        } catch (JWTVerificationException | IllegalArgumentException ex) {
            return Optional.empty();
        }
    }
}
