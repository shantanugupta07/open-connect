package com.openconnect.backend.auth.dto;

public record WsTicketResponse(String ticket, long expiresInSeconds) {}
