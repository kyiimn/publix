# API Reverse Proxy Configuration

`cts/system` uses `VITE_API_ORIGIN` to prefix every API request. In development, Vite's built-in proxy handles this. In production, a reverse proxy must forward `/api` requests to the API server.

## Environment Variable

| Environment | `VITE_API_ORIGIN` | Behavior |
|---|---|---|
| Development | `/api` | Vite dev server proxies `/api/*` → `http://localhost:3000/*` |
| Production | `/api` | Reverse proxy (nginx/Apache) strips `/api` and forwards to API server |

## Vite Dev Server (Built-in)

Already configured in `vite.config.ts`:

```ts
server: {
  proxy: {
    '/api': {
      target: 'http://localhost:3000',
      changeOrigin: true,
      rewrite: (path) => path.replace(/^\/api/, ''),
    },
  },
},
```

No additional setup needed — `pnpm dev` works out of the box.

---

## Nginx

```nginx
server {
    listen 80;
    server_name example.com;

    # cts/system static files (base: /system)
    root /var/www/cts/system/dist;
    index index.html;

    # API reverse proxy: strip /api prefix and forward to backend
    location /api/ {
        proxy_pass http://127.0.0.1:3000/;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    # SPA fallback: serve index.html for all non-file, non-api routes under /system
    location /system/ {
        try_files $uri $uri/ /system/index.html;
    }
}
```

**Key points:**

- `location /api/` matches all paths starting with `/api/`.
- `proxy_pass http://127.0.0.1:3000/;` — the trailing `/` strips the `/api` prefix.
  - Request `/api/system/users` → forwarded as `/system/users`
- `try_files` under `/system/` serves the SPA for all non-API routes.
- If both `layout-ui` and `cts/system` are served from the same domain, combine the `location` blocks into a single `server` block.

---

## Apache (httpd)

Enable `mod_proxy` and `mod_proxy_http`:

```bash
a2enmod proxy proxy_http
```

### VirtualHost configuration

```apache
<VirtualHost *:80>
    ServerName example.com
    DocumentRoot /var/www/cts/system/dist

    # API reverse proxy: strip /api prefix and forward to backend
    ProxyPreserveHost On
    ProxyPass /api/ http://127.0.0.1:3000/
    ProxyPassReverse /api/ http://127.0.0.1:3000/

    # Request headers for backend
    RequestHeader set X-Forwarded-Proto %{REQUEST_SCHEME}s

    # SPA fallback: serve index.html for all non-file routes under /system
    <Directory /var/www/cts/system/dist>
        Options -Indexes
        AllowOverride None
        Require all granted

        FallbackResource /system/index.html
    </Directory>
</VirtualHost>
```

**Key points:**

- `ProxyPass /api/ http://127.0.0.1:3000/` — the trailing `/` on both sides strips `/api`.
  - Request `/api/system/users` → forwarded as `/system/users`
- `ProxyPreserveHost On` keeps the original `Host` header.
- `FallbackResource /system/index.html` serves the SPA for all routes not matching a static file.

---

## HTTPS (Production)

Both nginx and Apache configurations above use plain HTTP on port 80. In production, add TLS termination — typically via a load balancer or by adding SSL directives to the same server block.

**nginx with TLS:**

```nginx
server {
    listen 443 ssl http2;
    server_name example.com;

    ssl_certificate     /etc/ssl/certs/example.com.crt;
    ssl_certificate_key /etc/ssl/private/example.com.key;

    # ... (same location blocks as above)
}
```

**Apache with TLS:**

```apache
<VirtualHost *:443>
    ServerName example.com

    SSLEngine On
    SSLCertificateFile     /etc/ssl/certs/example.com.crt
    SSLCertificateKeyFile  /etc/ssl/private/example.com.key

    # ... (same ProxyPass and Directory blocks as above)
</VirtualHost>
```

---

## Quick Reference

| Request | Path after proxy strip |
|---|---|
| `/api/auth/login` | `/auth/login` |
| `/api/system/users` | `/system/users` |
| `/api/storage/layout/...` | `/storage/layout/...` |
| `/api/ping` | `/ping` |