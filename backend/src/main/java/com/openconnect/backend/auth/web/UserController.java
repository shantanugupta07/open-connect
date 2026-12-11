package com.openconnect.backend.auth.web;

import com.openconnect.backend.auth.dto.UserSummaryResponse;
import com.openconnect.backend.auth.service.UserSearchService;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/users")
@RequiredArgsConstructor
public class UserController {

    private final UserSearchService userSearchService;

    @GetMapping("/search")
    public List<UserSummaryResponse> searchUsers(@RequestParam("q") String query) {
        return userSearchService.searchUsers(query);
    }
}
