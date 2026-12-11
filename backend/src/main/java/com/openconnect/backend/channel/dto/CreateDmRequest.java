package com.openconnect.backend.channel.dto;

import jakarta.validation.constraints.NotNull;
import java.util.UUID;

public record CreateDmRequest(@NotNull UUID targetUserId) {}
