# النشر على Hostinger

**Deploying the IQRA Academy portal on Hostinger**

> **متطلّب حرج:** يحتاج التطبيق إلى **Node.js 22.5 أو أحدث** (لأنه يستخدم وحدة `node:sqlite` المدمجة في Node، بلا أي تبعيات أصلية).
> Critical requirement: **Node.js 22.5+** (built-in `node:sqlite`). If the panel only offers an older Node, use the **VPS** path.

Two supported paths:

* **A) Shared / Cloud Node hosting** — deploy via the hPanel control panel (no root).
* **B) VPS** — full control, use PM2 + nginx + certbot.

The app is self-contained: **`app/`** is the deployable tree, the entry file is **`server/index.js`**, the only production dependency is `express`, and the database is a single file at **`app/data/iqra.db`**.

---

## A) Shared / Cloud Node hosting (hPanel)

### 1. Upload the app

Upload the contents of the **`app/`** folder to your Node application directory (e.g. `~/domains/iqra.example.com/app`). Do **not** upload `node_modules/` or `data/` — they are rebuilt/created on the server.

You can use the hPanel **File Manager** or, if SSH is available:

```bash
scp -r app/ user@host:~/domains/iqra.example.com/app
# exclude heavy/private dirs if you use rsync instead:
# rsync -av --exclude node_modules --exclude data app/ user@host:~/domains/iqra.example.com/app/
```

### 2. Select Node version

In hPanel → **Node.js** (or **Setup Node.js App**): set **Node version = 22 or newer** and the **Application root** to the `app/` directory.

⚠️ Verify on the server that it is really ≥ 22.5:

```bash
node -v      # must print v22.x (x >= 5) or newer
```

If hPanel offers only Node 18/20, stop here and use the VPS path (B).

### 3. Install dependencies

Open the hPanel **Terminal** (or SSH) in the app directory:

```bash
cd ~/domains/iqra.example.com/app
npm ci --include=dev   # required for the certificate renderer
npx playwright install chromium
```

### 4. Set environment variables

Create `app/.env` from the template and edit it:

```bash
cp .env.example .env
nano .env
```

Minimum to set:

```dotenv
PORT=3000
HOST=0.0.0.0
NODE_ENV=production
SESSION_SECRET=CHANGE_ME_generate_with_openssl_rand_base64_48
ADMIN_SITE_TOKEN=adm_CHANGE_ME_your_admin_link_token
FORCE_HTTPS=1
```

Generate a real secret locally and paste it:

```bash
openssl rand -base64 48
```

* `SESSION_SECRET` — signing + field-encryption key. **Set it before the first import** and never change it afterwards.
* `ADMIN_SITE_TOKEN` — must equal the `?admin=` value in the admin link (`https://<domain>/?admin=<token>`).

> In hPanel you may instead paste these into the panel's **Environment Variables** UI. The app reads them from the process environment, so either method works. If you rely on `app/.env`, start the app with `node --env-file=.env server/index.js` (or keep using the panel's env UI).

### 5. First run: migrate → import → seed

```bash
cd ~/domains/iqra.example.com/app

npm run migrate
npm run import -- /home/user/backups/iqra-full-backup.json     # your backup JSON
ADMIN_USERNAME=admin \
ADMIN_PASSWORD='CHANGE_ME_password' \
ADMIN_PIN='CHANGE_ME_pin' \
npm run seed:admin
npm run verify
```

`npm run import` with no argument looks for `<repo>/recovery/data-private/iqra-full-backup.json` — on the server, always pass the **absolute path** to your uploaded backup JSON.

### 6. Start the app

Set the panel's **startup file** to `server/index.js` and **start** the application. Or, from the terminal:

```bash
node --env-file=.env server/index.js
```

Check the startup banner — it prints the database path and the entry URLs, including the admin link:

```
  Listening     http://0.0.0.0:3000
  Database      /…/app/data/iqra.db
  Admin entry   /?admin=adm_…
```

### 7. Enable HTTPS

In hPanel → **SSL** → issue a **free Let's Encrypt** certificate for the domain and toggle **Force HTTPS**. Keep `FORCE_HTTPS=1` in `.env` so responses carry HSTS.

### 8. Open the app

| URL | Purpose |
|---|---|
| `https://<domain>/?t=<teacher-token>` | Teacher portal |
| `https://<domain>/?admin=<ADMIN_SITE_TOKEN>` | Administration console |
| `https://<domain>/?join=male` · `/?join=female` | Registration |
| `https://<domain>/api/version` | Health check → `{"ok":true,"version":179}` |

---

## B) VPS (Ubuntu) — PM2 + nginx + HTTPS

```bash
# 1. Node 22 (via nvm), then deploy the app
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
source ~/.bashrc && nvm install 24 && nvm use 24

# 2. Upload/clone the app to /srv/iqra/app, then:
cd /srv/iqra/app
npm ci --include=dev
npx playwright install chromium
cp .env.example .env && nano .env        # set SESSION_SECRET + ADMIN_SITE_TOKEN

# 3. Prepare the database
npm run migrate
npm run import -- /srv/backups/iqra-full-backup.json
ADMIN_USERNAME=admin ADMIN_PASSWORD='CHANGE_ME_password' ADMIN_PIN='CHANGE_ME_pin' npm run seed:admin
npm run verify

# 4. Run under PM2
npm install -g pm2
pm2 start --name iqra --node-args="--env-file=.env" server/index.js
pm2 save && pm2 startup                  # run the printed command once
```

**nginx reverse proxy + TLS:**

```bash
sudo apt update && sudo apt install -y nginx certbot python3-certbot-nginx
sudo tee /etc/nginx/sites-available/iqra >/dev/null <<'CONF'
server {
    listen 80;
    server_name iqra.example.com;
    client_max_body_size 16m;            # >= JSON_LIMIT (12mb)
    location / {
        proxy_pass         http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header   Host              $host;
        proxy_set_header   X-Real-IP         $remote_addr;
        proxy_set_header   X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header   X-Forwarded-Proto $scheme;
    }
}
CONF
sudo ln -s /etc/nginx/sites-available/iqra /etc/nginx/sites-enabled/iqra
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d iqra.example.com      # free certificate + auto-renew
```

Make sure `FORCE_HTTPS=1` is set (HSTS) once TLS is live.

---

## First-run checklist (both paths)

```bash
npm run migrate      # idempotent schema
npm run import -- /absolute/path/to/backup.json   # add --wipe to replace all data
npm run seed:admin   # with ADMIN_USERNAME / ADMIN_PASSWORD / ADMIN_PIN
npm run verify       # expect: 18/18 passed
curl -fsS https://<domain>/api/version
```

## Backups (schedule these)

```bash
cd /path/to/app
npm run backup -- /home/user/backups     # consistent SQLite copy (safe while running)
npm run export -- /home/user/backups/iqra-export.json   # portable JSON
```

Keep `app/data/` (database + uploads) and the JSON exports in your host's scheduled backup, and store a copy **off-host**.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `Cannot find module 'node:sqlite'` | Node is older than 22.5 — switch the app's Node version in hPanel, or run `nvm install 24` on the VPS. |
| App starts then stops | Read the error in `pm2 logs iqra` (VPS) or the panel's logs; usually a missing dependency or a bad `.env` line. |
| `EADDRINUSE` | Another process holds the port; change `PORT` or stop the other app. |
| Admin login rejected | Re-run `npm run seed:admin` with the correct `ADMIN_*` values. |
| Admin link says access denied | The `?admin=` value must equal the deployed `ADMIN_SITE_TOKEN`; copy it from the startup log. |
| 413 on PDF export | Raise nginx `client_max_body_size` (and `JSON_LIMIT`) above the PDF size. |
| Admin PIN chip empty after a secret change | `SESSION_SECRET` changed after import — restore the original value, or re-run `npm run import` to re-encrypt. |
| Data gone after redeploy | Deploy/update without deleting `app/data/` (mount or keep it outside the code directory). |

For the complete deployment reference see **[docs/14 — Deployment Guide](../../docs/14_DEPLOYMENT_GUIDE.md)**.
