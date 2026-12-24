import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type CakebaseInstance, type CreateCakebaseOptions, createCakebase } from "@cakebase/core";
import { bindBlogApp } from "../functions/blog.ts";

const exampleDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const BLOG_I18N_EN = {
	title: "Realtime Blog CMS",
	subtitle: "Appliance Mode · TOML Collections · AST RLS · Bun.Image WebP",
	newPost: "New Post",
	publish: "Publish",
	draftBadge: "Draft",
	publishedBadge: "Published",
	comments: "Comments",
	heroImage: "Hero Image (PNG/WebP)",
	emptyPosts: "No posts yet. Publish your first story above.",
	welcomeBanner: "Welcome to the realtime blog!",
};

export const BLOG_I18N_FR = {
	title: "Blog en Temps Réel",
	subtitle: "Mode Appliance · Collections TOML · RLS AST · Bun.Image WebP",
	newPost: "Nouvel Article",
	publish: "Publier",
	draftBadge: "Brouillon",
	publishedBadge: "Publié",
	comments: "Commentaires",
	heroImage: "Image Principale (PNG/WebP)",
	emptyPosts: "Aucun article pour le moment.",
};

function renderBlogHtml(): string {
	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Realtime Blog CMS — Cakebase</title>
<style>
  :root {
    --bg: #f8fafc;
    --surface: #ffffff;
    --border: #e2e8f0;
    --text: #0f172a;
    --muted: #64748b;
    --accent: #2563eb;
    --accent-hover: #1d4ed8;
    --green: #059669;
    --amber: #d97706;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    background: var(--bg);
    color: var(--text);
    font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    line-height: 1.55;
    padding: 28px 20px;
  }
  .container { max-width: 920px; margin: 0 auto; }
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding-bottom: 18px;
    border-bottom: 1px solid var(--border);
    margin-bottom: 24px;
  }
  h1 { font-size: 1.45rem; font-weight: 700; letter-spacing: -0.02em; }
  .subtitle { color: var(--muted); font-size: 0.86rem; }
  .controls { display: flex; align-items: center; gap: 10px; }
  select, input, textarea, button {
    font: inherit;
    border-radius: 8px;
    border: 1px solid var(--border);
  }
  select, input, textarea { background: var(--surface); color: var(--text); padding: 8px 12px; }
  button {
    background: var(--accent);
    color: #fff;
    border-color: transparent;
    padding: 8px 14px;
    font-weight: 600;
    cursor: pointer;
  }
  button:hover { background: var(--accent-hover); }
  .status-pill {
    font-size: 0.78rem;
    color: var(--muted);
    background: var(--surface);
    border: 1px solid var(--border);
    padding: 5px 10px;
    border-radius: 999px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--amber); }
  .dot.live { background: var(--green); }
  .composer {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 18px;
    margin-bottom: 24px;
    display: grid;
    gap: 10px;
  }
  .composer h2 { font-size: 1rem; font-weight: 600; }
  .row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  @media (max-width: 640px) { .row { grid-template-columns: 1fr; } }
  .posts { display: grid; gap: 16px; }
  .post {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 12px;
    overflow: hidden;
  }
  .post img.hero { width: 100%; max-height: 280px; object-fit: cover; display: block; background: #e2e8f0; }
  .post-body { padding: 16px 18px; }
  .post-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 8px; }
  .post-title { font-size: 1.15rem; font-weight: 650; }
  .badge { font-size: 0.72rem; font-weight: 600; padding: 2px 8px; border-radius: 999px; text-transform: uppercase; }
  .badge.published { background: rgba(5, 150, 105, 0.12); color: var(--green); }
  .badge.draft { background: rgba(217, 119, 6, 0.12); color: var(--amber); }
  .comments { margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--border); font-size: 0.85rem; color: var(--muted); }
  .comment { padding: 4px 0; }
  .empty { text-align: center; padding: 30px; color: var(--muted); border: 1px dashed var(--border); border-radius: 12px; }
</style>
</head>
<body>
<div class="container">
  <header>
    <div>
      <h1 id="i18nTitle">Realtime Blog CMS</h1>
      <div id="i18nSubtitle" class="subtitle">Appliance Mode · TOML Collections · AST RLS · Bun.Image WebP</div>
    </div>
    <div class="controls">
      <span class="status-pill"><span id="sseDot" class="dot"></span>SSE Live</span>
      <select id="localeSelect" aria-label="Locale">
        <option value="en">EN</option>
        <option value="fr">FR</option>
      </select>
    </div>
  </header>

  <section class="composer">
    <h2 id="i18nNewPost">New Post</h2>
    <div class="row">
      <input id="postTitle" type="text" placeholder="Title" />
      <input id="postSlug" type="text" placeholder="slug-example" />
    </div>
    <textarea id="postBody" rows="3" placeholder="Write your story..."></textarea>
    <div class="row">
      <label style="font-size:0.84rem;color:var(--muted);display:flex;align-items:center;gap:8px;">
        <span id="i18nHeroLabel">Hero Image (PNG/WebP)</span>
        <input id="heroFile" type="file" accept="image/png,image/jpeg,image/webp" />
      </label>
      <div style="text-align:right;">
        <button id="publishBtn" type="button">Publish</button>
      </div>
    </div>
  </section>

  <section id="postsList" class="posts">
    <div class="empty" id="emptyState">No posts yet. Publish your first story above.</div>
  </section>
</div>

<script>
  const posts = new Map();
  const commentsByPost = new Map();
  let t = {
    title: "Realtime Blog CMS",
    subtitle: "Appliance Mode · TOML Collections · AST RLS · Bun.Image WebP",
    newPost: "New Post",
    publish: "Publish",
    draftBadge: "Draft",
    publishedBadge: "Published",
    comments: "Comments",
    heroImage: "Hero Image (PNG/WebP)",
    emptyPosts: "No posts yet. Publish your first story above.",
  };

  function escapeHtml(s) {
    return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function applyTranslations() {
    document.getElementById("i18nTitle").textContent = t.title || "Realtime Blog CMS";
    document.getElementById("i18nSubtitle").textContent = t.subtitle || "";
    document.getElementById("i18nNewPost").textContent = t.newPost || "New Post";
    document.getElementById("publishBtn").textContent = t.publish || "Publish";
    document.getElementById("i18nHeroLabel").textContent = t.heroImage || "Hero Image";
    renderPosts();
  }

  async function loadLocale(locale) {
    try {
      const res = await fetch("/v1/i18n/" + encodeURIComponent(locale) + "/blog");
      if (!res.ok) return;
      const data = await res.json();
      if (data && data.entries) {
        t = Object.assign({}, t, data.entries);
        applyTranslations();
      }
    } catch {}
  }

  function renderPosts() {
    const list = document.getElementById("postsList");
    if (posts.size === 0) {
      list.innerHTML = '<div class="empty">' + escapeHtml(t.emptyPosts || "No posts yet.") + "</div>";
      return;
    }
    const items = Array.from(posts.values()).reverse();
    list.innerHTML = items.map((p) => {
      const status = p.status === "published" ? "published" : "draft";
      const badge = status === "published" ? (t.publishedBadge || "Published") : (t.draftBadge || "Draft");
      const hero = p.hero_path
        ? '<img class="hero" alt="' + escapeHtml(p.title) + '" src="/v1/storage/render/media/' + encodeURIComponent(p.hero_path) + '?w=800&fmt=webp" />'
        : "";
      const cList = commentsByPost.get(p.id) || [];
      const commentsHtml = cList.map((c) => '<div class="comment">' + escapeHtml(c.body) + "</div>").join("");
      return \`
        <article class="post">
          \${hero}
          <div class="post-body">
            <div class="post-head">
              <div class="post-title">\${escapeHtml(p.title)}</div>
              <span class="badge \${status}">\${escapeHtml(badge)}</span>
            </div>
            <p>\${escapeHtml(p.body)}</p>
            <div class="comments">
              <strong>\${escapeHtml(t.comments || "Comments")} (\${cList.length})</strong>
              \${commentsHtml}
            </div>
          </div>
        </article>\`;
    }).join("");
  }

  async function refreshInitial() {
    try {
      const [pRes, cRes] = await Promise.all([
        fetch("/v1/collections/posts").then((r) => r.json()),
        fetch("/v1/collections/comments").then((r) => r.json()),
      ]);
      for (const row of (pRes.data || [])) posts.set(row.id, row);
      for (const row of (cRes.data || [])) {
        const arr = commentsByPost.get(row.post_id) || [];
        arr.push(row);
        commentsByPost.set(row.post_id, arr);
      }
      renderPosts();
    } catch {}
  }

  const sseDot = document.getElementById("sseDot");
  const postsStream = new EventSource("/v1/realtime/collections/posts");
  postsStream.addEventListener("connected", () => sseDot.classList.add("live"));
  for (const ev of ["create", "update"]) {
    postsStream.addEventListener(ev, (e) => {
      try {
        const msg = JSON.parse(e.data);
        if (msg.record && msg.record.id) {
          posts.set(msg.record.id, msg.record);
          renderPosts();
        }
      } catch {}
    });
  }

  const commentsStream = new EventSource("/v1/realtime/collections/comments");
  for (const ev of ["create", "update"]) {
    commentsStream.addEventListener(ev, (e) => {
      try {
        const msg = JSON.parse(e.data);
        if (msg.record && msg.record.post_id) {
          const arr = commentsByPost.get(msg.record.post_id) || [];
          arr.push(msg.record);
          commentsByPost.set(msg.record.post_id, arr);
          renderPosts();
        }
      } catch {}
    });
  }

  document.getElementById("localeSelect").addEventListener("change", (e) => {
    loadLocale(e.target.value);
  });

  loadLocale("en");
  refreshInitial();
</script>
</body>
</html>`;
}

export async function createBlogApp(
	opts: Partial<CreateCakebaseOptions> = {},
): Promise<CakebaseInstance> {
	const blogHtml = renderBlogHtml();
	const userExtraRoutes = opts.extraRoutes;

	const app = await createCakebase({
		cwd: exampleDir,
		mode: "appliance",
		functionsDir: join(exampleDir, "functions"),
		...opts,
		extraRoutes: (router) => {
			router.add(
				"GET",
				"/",
				() =>
					new Response(blogHtml, {
						status: 200,
						headers: { "Content-Type": "text/html; charset=utf-8" },
					}),
				{ roles: ["all", "api"], tag: "ui" },
			);
			userExtraRoutes?.(router);
		},
	});

	bindBlogApp(app);

	const mainConn = await app.branches.getConnection("main");
	await app.product.setI18nBundle(mainConn, {
		tenantId: "default",
		branch: "main",
		locale: "en",
		namespace: "blog",
		entries: BLOG_I18N_EN,
	});
	await app.product.setI18nBundle(mainConn, {
		tenantId: "default",
		branch: "main",
		locale: "fr",
		namespace: "blog",
		entries: BLOG_I18N_FR,
	});

	return app;
}
