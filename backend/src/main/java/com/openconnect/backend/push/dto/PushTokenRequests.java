package com.openconnect.backend.push.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

public final class PushTokenRequests {

    private PushTokenRequests() {}

    public record RegisterPushTokenRequest(
            @NotBlank
            @Pattern(regexp = "IOS|ANDROID", message = "platform must be IOS or ANDROID")
            String platform,

            @NotBlank
            @Pattern(regexp = "FCM|APNS|APNS_VOIP", message = "tokenType must be FCM, APNS, or APNS_VOIP")
            String tokenType,

            @NotBlank
            @Size(max = 512)
            String token,

            @Size(max = 255)
            String deviceInfo
    ) {}

    public record UnregisterPushTokenRequest(
            @NotBlank
            @Size(max = 512)
            String token
    ) {}
}
