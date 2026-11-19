# API Reverse Proxy Configuration

`cts/layout` uses `VITE_API_ORIGIN` to prefix every API request. In development, Vite's built-in proxy handles this. In production, a reverse proxy must forward `/api` requests to the API server.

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

    # Frontend static files
    root /var/www/cts/layout/dist;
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

    # SPA fallback: serve index.html for all non-file, non-api routes
    location / {
        try_files $uri $uri/ /index.html;
    }
}
```

**Key points:**

- `location /api/` matches all paths starting with `/api/`.
- `proxy_pass http://127.0.0.1:3000/;` — the trailing `/` strips the `/api` prefix.
  - Request `/api/admin/media` → forwarded as `/admin/media`
- `try_files` serves the SPA for all non-API routes.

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
    DocumentRoot /var/www/cts/layout/dist

    # API reverse proxy: strip /api prefix and forward to backend
    ProxyPreserveHost On
    ProxyPass /api/ http://127.0.0.1:3000/
    ProxyPassReverse /api/ http://127.0.0.1:3000/

    # Request headers for backend
    RequestHeader set X-Forwarded-Proto %{REQUEST_SCHEME}s

    # SPA fallback: serve index.html for all non-file routes
    <Directory /var/www/cts/layout/dist>
        Options -Indexes
        AllowOverride None
        Require all granted

        FallbackResource /index.html
    </Directory>
</VirtualHost>
```

**Key points:**

- `ProxyPass /api/ http://127.0.0.1:3000/` — the trailing `/` on both sides strips `/api`.
  - Request `/api/admin/media` → forwarded as `/admin/media`
- `ProxyPreserveHost On` keeps the original `Host` header.
- `FallbackResource /index.html` serves the SPA for all routes not matching a static file.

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
| `/api/admin/media` | `/admin/media` |
| `/api/planner/daily` | `/planner/daily` |
| `/api/editor/page-layout` | `/editor/page-layout` |
| `/api/ad-editor/ad-layout` | `/ad-editor/ad-layout` |
| `/api/code/font` | `/code/font` |
| `/api/desk/article` | `/desk/article` |
| `/api/storage/layout/...` | `/storage/layout/...` |
| `/api/ping` | `/ping` |

---

## Sub-path Deployment

Set `VITE_BASE_PATH` when the app must be served under a prefix (e.g. `https://example.com/publix/`).
The value is normalized (`publix`, `/publix`, and `/publix/` are equivalent), so it can be set in
`.env`, in the shell, or in the Docker build without changing code.

```bash
VITE_BASE_PATH=/publix pnpm build
```

This produces:

| Item | Value |
|---|---|
| Asset URLs | `/publix/assets/...` |
| Router basepath | `/publix` (routes: `/publix/editor`, `/publix/admin`, ...) |
| API requests | unchanged — `VITE_API_ORIGIN=/api` still targets the origin root |

`VITE_API_ORIGIN` is intentionally **not** prefixed by `VITE_BASE_PATH`; the API remains at the
domain root, so the same reverse proxy block works for root and sub-path deployments.

### Nginx under a sub-path

Place the build output at `/var/www/publix/` (`dist/` contents) and serve it with a matching
location. The SPA fallback must point at the prefixed `index.html`:

```nginx
server {
    listen 80;
    server_name example.com;

    root /var/www;

    location /publix/ {
        try_files $uri $uri/ /publix/index.html;
    }

    location /api/ {
        proxy_pass http://127.0.0.1:3000/;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Without the trailing `/` request (`https://example.com/publix`), nginx redirects to `/publix/`
only if the location ends with a slash **and** the directory exists — otherwise add an explicit
redirect:

```nginx
location = /publix {
    return 301 /publix/;
}
```

In development, the same env var works with the Vite dev server:
`VITE_BASE_PATH=/publix pnpm dev` serves the app at `http://localhost:5173/publix/`.