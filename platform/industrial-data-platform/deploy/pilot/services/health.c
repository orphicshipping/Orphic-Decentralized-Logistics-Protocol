#define _POSIX_C_SOURCE 200809L
#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <poll.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <sys/socket.h>
#include <time.h>
#include <unistd.h>

/* Fixed, credential-free loopback readiness probes. No URL, DNS, proxy,
 * environment, authorization header, redirects or arbitrary port is accepted. */
enum { DEADLINE_MS = 2000, RESPONSE_BYTES = 8192 };

static int64_t now_ms(void) {
    struct timespec value;
    if (clock_gettime(CLOCK_MONOTONIC, &value) != 0) return -1;
    return (int64_t)value.tv_sec * 1000 + value.tv_nsec / 1000000;
}

static int wait_fd(int fd, short events, int64_t deadline) {
    for (;;) {
        int64_t now = now_ms();
        if (now < 0 || now >= deadline) return -1;
        struct pollfd request = { .fd = fd, .events = events, .revents = 0 };
        int result = poll(&request, 1, (int)(deadline - now));
        if (result < 0 && errno == EINTR) continue;
        if (result <= 0 || (request.revents & (POLLERR | POLLNVAL)) != 0) return -1;
        if ((request.revents & events) != 0 || (request.revents & POLLHUP) != 0) return 0;
    }
}

static int valid_response(char *response, size_t length) {
    if (length < 16 || memchr(response, '\0', length) != NULL) return 0;
    response[length] = '\0';
    char *line_end = strstr(response, "\r\n");
    char *header_end = strstr(response, "\r\n\r\n");
    if (line_end == NULL || header_end == NULL || line_end >= header_end + 2) return 0;
    size_t status_length = (size_t)(line_end - response);
    if (status_length < 12 ||
        (memcmp(response, "HTTP/1.0 200", 12) != 0 && memcmp(response, "HTTP/1.1 200", 12) != 0) ||
        (status_length > 12 && response[12] != ' ')) return 0;

    /* HTTP/1.0 plus Connection: close avoids chunked transfer. Refuse an
     * unsolicited transfer encoding, duplicate/invalid lengths and truncated
     * length-delimited bodies instead of accepting only a status-line prefix. */
    int has_length = 0;
    size_t content_length = 0;
    char *header = line_end + 2;
    while (header < header_end) {
        char *end = strstr(header, "\r\n");
        if (end == NULL || end > header_end || end == header || *header == ' ' || *header == '\t') return 0;
        char *colon = memchr(header, ':', (size_t)(end - header));
        if (colon == NULL || colon == header) return 0;
        size_t name_length = (size_t)(colon - header);
        for (size_t i = 0; i < name_length; i++) {
            unsigned char byte = (unsigned char)header[i];
            if (!((byte >= 'a' && byte <= 'z') || (byte >= 'A' && byte <= 'Z') ||
                  (byte >= '0' && byte <= '9') || byte == '-')) return 0;
        }
        if (name_length == 17 && strncasecmp(header, "Transfer-Encoding", 17) == 0) return 0;
        if (name_length == 14 && strncasecmp(header, "Content-Length", 14) == 0) {
            if (has_length) return 0;
            has_length = 1;
            char *value = colon + 1;
            while (value < end && (*value == ' ' || *value == '\t')) value++;
            if (value == end) return 0;
            for (; value < end; value++) {
                if (*value < '0' || *value > '9' || content_length > RESPONSE_BYTES / 10) return 0;
                content_length = content_length * 10 + (size_t)(*value - '0');
                if (content_length > RESPONSE_BYTES) return 0;
            }
        }
        header = end + 2;
    }
    return !has_length || content_length == length - (size_t)(header_end + 4 - response);
}

static int probe(uint16_t port, const char *request) {
    int result = 1;
    int64_t start = now_ms();
    if (start < 0) return result;
    int64_t deadline = start + DEADLINE_MS;
    int fd = socket(AF_INET, SOCK_STREAM | SOCK_CLOEXEC | SOCK_NONBLOCK, IPPROTO_TCP);
    if (fd < 0) return result;
    struct sockaddr_in address = { .sin_family = AF_INET, .sin_port = htons(port) };
    if (inet_pton(AF_INET, "127.0.0.1", &address.sin_addr) != 1) goto done;
    if (connect(fd, (struct sockaddr *)&address, sizeof(address)) != 0) {
        if (errno != EINPROGRESS || wait_fd(fd, POLLOUT, deadline) != 0) goto done;
        int error = 0;
        socklen_t size = sizeof(error);
        if (getsockopt(fd, SOL_SOCKET, SO_ERROR, &error, &size) != 0 || error != 0) goto done;
    }
    size_t sent = 0, request_length = strlen(request);
    while (sent < request_length) {
        int64_t now = now_ms();
        if (now < 0 || now >= deadline) goto done;
        ssize_t amount = send(fd, request + sent, request_length - sent, MSG_NOSIGNAL);
        if (amount < 0) {
            if (errno == EINTR) continue;
            if ((errno == EAGAIN || errno == EWOULDBLOCK) && wait_fd(fd, POLLOUT, deadline) == 0) continue;
            goto done;
        }
        if (amount == 0) goto done;
        sent += (size_t)amount;
    }
    char response[RESPONSE_BYTES + 2];
    size_t received = 0;
    for (;;) {
        int64_t now = now_ms();
        if (now < 0 || now >= deadline) goto done;
        ssize_t amount = recv(fd, response + received, RESPONSE_BYTES + 1 - received, 0);
        if (amount < 0) {
            if (errno == EINTR) continue;
            if ((errno == EAGAIN || errno == EWOULDBLOCK) && wait_fd(fd, POLLIN, deadline) == 0) continue;
            goto done;
        }
        if (amount == 0) break;
        received += (size_t)amount;
        if (received > RESPONSE_BYTES) goto done;
    }
    int64_t finish = now_ms();
    if (finish >= 0 && finish < deadline && valid_response(response, received)) result = 0;
done:
    close(fd);
    return result;
}

int main(int argc, char **argv) {
    if (argc != 2) return 64;
    if (strcmp(argv[1], "seaweedfs") == 0)
        return probe(9000, "GET /status HTTP/1.0\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n");
    if (strcmp(argv[1], "prometheus") == 0)
        return probe(9090, "GET /-/ready HTTP/1.0\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n");
    return 64;
}
