# Production service hardening

Apply these files to each independently deployed instance after reviewing the instance-specific paths:

```sh
install -d -m 0755 /etc/systemd/system/yp666-api.service.d /etc/systemd/system/ii88-api.service.d
install -m 0644 deploy/yp666-api-hardening.conf /etc/systemd/system/yp666-api.service.d/hardening.conf
install -m 0644 deploy/yp666-api-hardening.conf /etc/systemd/system/ii88-api.service.d/hardening.conf
install -d -m 0755 /etc/systemd/system/yp666-backup.service.d /etc/systemd/system/ii88-backup.service.d
install -m 0644 deploy/yp666-backup-hardening.conf /etc/systemd/system/yp666-backup.service.d/hardening.conf
install -m 0644 deploy/yp666-backup-hardening.conf /etc/systemd/system/ii88-backup.service.d/hardening.conf
```

The API unit files must retain their own `User`, `WorkingDirectory`, `EnvironmentFile`, `PORT`, `ExecStartPre`, `ExecStart`, and `ReadWritePaths`. The drop-in adds restart limits, a 90-second startup budget, a 30-second graceful stop, process sandboxing, a 512 MiB high-memory watermark and 768 MiB hard limit, 256 tasks, a 65,536 file-descriptor limit, and a 200% CPU cap. The backup drop-in uses lower limits because it is a short-lived oneshot. The API enforces the published image and video upload limits from the admin settings; the default video limit is 50 MB and the maximum configurable video limit is 200 MB. Set Nginx `client_max_body_size 202m` to accommodate the largest permitted file plus multipart overhead. The API media decoder needs temporary native memory and should be allowed to finish instead of being killed by an aggressive timeout.

Install the Nginx rate-limit zones in the global `http {}` context. Debian's `/etc/nginx/conf.d/*.conf` is loaded from that context:

```sh
install -m 0644 deploy/nginx-hardening-http.conf /etc/nginx/conf.d/yp666-hardening.conf
install -m 0644 deploy/nginx-api-unavailable.conf /etc/nginx/snippets/yp666-api-unavailable.conf
```

Use the updated site template (or merge the same directives into both `yp88.tw` and `ii88.tw` virtual hosts). Run `nginx -t` before reload. The named error path returns a generic JSON 503 with `Retry-After: 5`; upstream details and stack traces never reach browsers. `proxy_next_upstream off` prevents Nginx from replaying POST requests after a failed upstream connection. The request rate and connection zones apply at the edge, while the application capacity gates remain the final protection for expensive upload/auth work.

After installing the files:

```sh
systemctl daemon-reload
systemctl restart yp666-api ii88-api
systemctl restart yp666-backup.service ii88-backup.service
nginx -t && systemctl reload nginx
systemd-analyze verify yp666-api.service ii88-api.service yp666-backup.service ii88-backup.service
```

Check the resulting `NRestarts`, `MemoryCurrent`, `TasksCurrent`, `Result`, and `/api/health` for both instances. A database outage should produce a generic 503 at the public edge and a bounded API restart loop; it must not expose SQL errors. Do not add an automatic retry around POST/message/upload handlers: a timeout or reconnect can otherwise create duplicate writes.
