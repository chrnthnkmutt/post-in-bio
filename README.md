# post-in-bio

Post-In-Bio is for Instagram users who would like their followers to read more about each post.

It's a link-in-bio page that looks like your Instagram grid. Each tile shows the original post image, and clicking it opens the blog article (or any URL) you attached to it.

Styled with the "Blueprint" design guideline: blueprint-blue graph-paper background, Google Sans / Google Sans Code, amber labels.

## Run it

Needs Node 18+ (no dependencies to install).

```bash
ADMIN_PASSWORD=yourpassword node server.js
```

- Public page: http://localhost:3000
- Admin: http://localhost:3000/admin (default password is `admin` if `ADMIN_PASSWORD` isn't set, so change it before deploying)

`PORT` changes the port.

## Adding a post

In `/admin`:

1. Paste an Instagram post link and click **Fetch** to pull the image and caption, or upload the image yourself.
2. Enter the blog URL the post should open.
3. Click **Add post**.

**Note:** Instagram's public preview only provides a square crop of the first slide. For the complete image (for example a 3:4 carousel cover), upload the slide yourself. Fetch relies on Instagram's public page and may stop working if Instagram changes or blocks it.

## Data

Posts are stored in `data/posts.json` and uploaded images in `uploads/`. Both are created on first run and are git-ignored. Deploy somewhere with a persistent disk (a small VPS, or Render/Railway with a disk), not a serverless host.

## Files

| File | What it does |
|---|---|
| `server.js` | Zero-dependency Node server: public API, admin login, import, uploads |
| `public/index.html` | Public grid |
| `public/admin.html` | Admin page |
| `public/style.css` | Blueprint design system |
