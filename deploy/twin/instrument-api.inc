# Included only by exact admitted control/instrument API locations.
if ($http_origin != $instrument_required_origin) { return 403; }
if ($instrument_json_allowed = 0) { return 415; }

auth_request /_internal/oauth2/auth;
auth_request_set $session_access_token $upstream_http_x_auth_request_access_token;
auth_request_set $refreshed_session_cookie $upstream_http_set_cookie;
add_header Set-Cookie $refreshed_session_cookie always;

client_max_body_size 256k;
client_body_timeout 10s;
resolver 127.0.0.11 valid=10s ipv6=off;
set $platform_api $instrument_api_upstream;
proxy_pass $platform_api;
proxy_http_version 1.1;
proxy_set_header Host $host;
proxy_set_header Authorization "Bearer $session_access_token";
proxy_set_header X-Forwarded-Access-Token "";
proxy_set_header X-Auth-Request-Access-Token "";
proxy_set_header X-Auth-Request-User "";
proxy_set_header X-Auth-Request-Email "";
proxy_set_header X-Auth-Request-Groups "";
proxy_set_header X-Auth-Request-Preferred-Username "";
proxy_set_header X-Forwarded-User "";
proxy_set_header X-Forwarded-Email "";
proxy_set_header X-Forwarded-Groups "";
proxy_set_header X-Forwarded-Preferred-Username "";
proxy_set_header X-Forwarded-Authorization "";
proxy_set_header Proxy-Authorization "";
proxy_set_header Cookie "";
proxy_set_header X-Tenant-Id $http_x_tenant_id;
proxy_set_header X-Read-Purpose $http_x_read_purpose;
proxy_set_header Origin $http_origin;
proxy_set_header X-Forwarded-Proto $twin_public_scheme;
proxy_connect_timeout 3s;
proxy_read_timeout 30s;
proxy_buffering off;
