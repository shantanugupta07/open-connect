package com.openconnect.backend.auth.domain;

import java.util.UUID;

public record AuthenticatedUser(UUID id, String username) {}
