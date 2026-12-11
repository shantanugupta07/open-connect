package com.openconnect.backend.config;

import com.openconnect.backend.realtime.TicketHandshakeInterceptor;
import com.openconnect.backend.realtime.handler.ChatWebSocketHandler;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.socket.config.annotation.EnableWebSocket;
import org.springframework.web.socket.config.annotation.WebSocketConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketHandlerRegistry;

@Configuration
@EnableWebSocket
@RequiredArgsConstructor
public class WebSocketConfig implements WebSocketConfigurer {

    private final ChatWebSocketHandler chatWebSocketHandler;
    private final TicketHandshakeInterceptor ticketHandshakeInterceptor;
    private final AppProperties appProperties;

    @Override
    public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        String[] origins = appProperties.cors().allowedOrigins().toArray(String[]::new);
        registry.addHandler(chatWebSocketHandler, "/ws")
                .addInterceptors(ticketHandshakeInterceptor)
                .setAllowedOriginPatterns(origins);
    }
}
