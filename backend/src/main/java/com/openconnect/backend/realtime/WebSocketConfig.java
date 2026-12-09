package com.openconnect.backend.realtime;

import com.openconnect.backend.config.AppProperties;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.socket.config.annotation.EnableWebSocket;
import org.springframework.web.socket.config.annotation.WebSocketConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketHandlerRegistry;

@Configuration
@EnableWebSocket
public class WebSocketConfig implements WebSocketConfigurer {

    private final ChatWebSocketHandler chatWebSocketHandler;
    private final TicketHandshakeInterceptor ticketHandshakeInterceptor;
    private final AppProperties appProperties;

    public WebSocketConfig(
            ChatWebSocketHandler chatWebSocketHandler,
            TicketHandshakeInterceptor ticketHandshakeInterceptor,
            AppProperties appProperties
    ) {
        this.chatWebSocketHandler = chatWebSocketHandler;
        this.ticketHandshakeInterceptor = ticketHandshakeInterceptor;
        this.appProperties = appProperties;
    }

    @Override
    public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        String[] origins = appProperties.cors().allowedOrigins().toArray(String[]::new);
        registry.addHandler(chatWebSocketHandler, "/ws")
                .addInterceptors(ticketHandshakeInterceptor)
                .setAllowedOriginPatterns(origins);
    }
}
