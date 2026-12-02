# post-in-bio

Post-In-Bio is for Instagram users who would like their followers to read more about each post.

It's a link-in-bio page that looks like your Instagram grid. Each tile shows the original post image, and clicking it opens the blog article (or any URL) you attached to it.

Styled with the "Blueprint" design guideline: blueprint-blue graph-paper background, Google Sans / Google Sans Code, amber labels.

## Run it

Needs Node 18+. Run `npm install` once (only needed for the Vercel Blob client, used when deployed).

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

Locally, posts are stored in `data/posts.json` and uploaded images in `uploads/` (both git-ignored). On Vercel there is no persistent disk, so the app stores posts (`posts.json`) and images in **Vercel Blob** instead; it switches automatically when `BLOB_READ_WRITE_TOKEN` is set.

## Deploy to Vercel

1. Import this repo as a Vercel project (no build settings needed).
2. Create a Blob store and connect it to the project (Storage tab). That sets `BLOB_READ_WRITE_TOKEN`.
3. Add an `ADMIN_PASSWORD` environment variable. Until it's set, login is disabled in production.
4. Redeploy, then open `/admin`.

Notes: Vercel limits request bodies to about 4.5 MB, so the admin page shrinks large images to 1600px JPEG before upload. Instagram may block Fetch requests that come from Vercel's servers; if that happens, upload the image instead.

## Files

| File | What it does |
|---|---|
| `lib/app.js` | Request handler: API, signed-cookie admin login, import, storage (local files or Vercel Blob) |
| `server.js` | Local server wrapping `lib/app.js` |
| `api/[...path].js` | Vercel entry for `/api/*` |
| `vercel.json` | Clean URLs (`/admin`) and function timeout |
| `public/index.html` | Public grid |
| `public/admin.html` | Admin page |
| `public/style.css` | Blueprint design system |
