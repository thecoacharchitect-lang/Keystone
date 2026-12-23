/** Facebook Pages, Instagram (business), Ads Insights, LinkedIn image posts, Apify. Official APIs only. */
import { CONFIG } from "../../config";
import { toNum, toText } from "../expr";
import { ModuleError, type ModuleIO, type ModuleImpl } from "../types";
import { apiCallModule, request, toBytes } from "./net";

/** A client's connection posts only to that client's own page or account, whatever the step says. */
async function ownAsset(io: ModuleIO, asked: unknown, key: string) {
  const c = await io.connection();
  if (!c.owner) return toText(asked);
  const own = c.config?.[key];
  if (!own) throw new Error(`${io.label}: ${c.label} has nothing connected`);
  if (toText(asked) && toText(asked) !== own) throw new Error(`${io.label}: ${toText(asked)} is not this client's (connected: ${own})`);
  return own;
}

// ---------- Meta Graph API ----------
const GRAPH = () => `https://graph.facebook.com/${CONFIG.META_GRAPH_VERSION}`;

/** The connection's long-lived user or system-user token. */
async function metaToken(io: ModuleIO) {
  const c = await io.connection();
  const t = c.secret.access_token ?? c.secret.token;
  if (!t) throw new Error(`${io.label}: connection ${c.label} has no access token`);
  return t as string;
}

async function graph(io: ModuleIO, path: string, init: { method?: string; params?: Record<string, unknown>; form?: FormData; token?: string } = {}) {
  const token = init.token ?? (await metaToken(io));
  const method = init.method ?? "GET";
  const url = new URL(/^https?:/.test(path) ? path : `${GRAPH()}/${path.replace(/^\/+/, "")}`);
  let body: BodyInit | undefined;
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (method === "GET") {
    for (const [k, v] of Object.entries(init.params ?? {})) if (v !== undefined && v !== "") url.searchParams.set(k, toText(v));
  } else if (init.form) body = init.form;
  else {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(Object.fromEntries(Object.entries(init.params ?? {}).filter(([, v]) => v !== undefined && v !== "")));
  }
  const r = await request(io, url.toString(), { method, headers, body }, { stopOnError: false });
  const b = r.body as any;
  if (r.statusCode >= 400 || b?.error) throw new ModuleError(`${io.label}: Meta ${r.statusCode}: ${b?.error?.message ?? toText(b).slice(0, 300)}`, b);
  return b;
}

/** Pages need a page token: use one saved on the connection, else ask Graph for it. */
const pageTokens = new Map<string, string>();
async function pageToken(io: ModuleIO, pageId: string) {
  const c = await io.connection();
  if (c.secret.page_access_token) return c.secret.page_access_token as string;
  const key = `${c.id}:${pageId}`;
  if (!pageTokens.has(key)) {
    const b = await graph(io, pageId, { params: { fields: "access_token" } });
    if (!b.access_token) throw new Error(`${io.label}: no page token for page ${pageId} (does the connection manage this page?)`);
    pageTokens.set(key, b.access_token);
  }
  return pageTokens.get(key)!;
}
export const _clearPageTokens = () => pageTokens.clear();

const POST_FIELDS = "id,message,created_time,full_picture,permalink_url,status_type,is_published";
const fakeId = () => ({ id: "shadow", post_id: "shadow", shadow: true });

const facebook: Record<string, ModuleImpl> = {
  /** One photo → /photos; several → unpublished photos attached to one feed post. Output id is the post id. */
  "facebook-pages:CreatePostWithPhotos": {
    effect: true,
    shadow: fakeId,
    async run(io) {
      const i = io.input;
      const page = await ownAsset(io, i.page_id, "page_id");
      const token = await pageToken(io, page);
      const photos: any[] = Array.isArray(i.photos) ? i.photos : [];
      if (!photos.length) throw new Error(`${io.label}: no photos`);
      const upload = async (p: any, published: boolean) => {
        const fd = new FormData();
        if (p.type === "url" || p.url) fd.append("url", toText(p.url));
        else fd.append("source", new Blob([toBytes(p.data)]), toText(p.fileName || "photo.jpg"));
        if (published) fd.append("message", toText(i.message ?? ""));
        fd.append("published", String(published));
        return graph(io, `${page}/photos`, { method: "POST", form: fd, token });
      };
      if (photos.length === 1) {
        const b = await upload(photos[0], true);
        return { id: b.post_id ?? b.id, post_id: b.post_id ?? b.id, photo_id: b.id };
      }
      const ids: string[] = [];
      for (const p of photos) ids.push((await upload(p, false)).id);
      const b = await graph(io, `${page}/feed`, { method: "POST", token, params: { message: i.message, attached_media: ids.map((media_fbid) => ({ media_fbid })) } });
      return { id: b.id, post_id: b.id };
    },
  },
  "facebook-pages:GetPost": {
    async run(io) {
      const token = io.input.page_id ? await pageToken(io, toText(io.input.page_id)) : undefined;
      return graph(io, toText(io.input.id), { params: { fields: io.input.fields ? toText(io.input.fields) : POST_FIELDS }, token });
    },
  },
};

/** Paged Graph list → every item (one bundle each), up to `limit`. */
async function allPages(io: ModuleIO, first: any, limit: number) {
  const out: unknown[] = [];
  let page = first;
  while (page) {
    out.push(...(page.data ?? []));
    if (out.length >= limit || !page.paging?.next) break;
    page = await graph(io, page.paging.next);
  }
  return out.slice(0, limit);
}

const insights: Record<string, ModuleImpl> = {
  "facebook-insights:GetAdAccountInsights": {
    async run(io) {
      const i = io.input;
      const fields = Array.isArray(i.fields) ? i.fields.join(",") : toText(i.fields);
      const params: Record<string, unknown> = { level: i.level, fields, time_increment: i.time_increment, limit: Math.min(toNum(i.limit) || 100, 500) };
      if (i.specify_date === "time_range" || i.since) params.time_range = JSON.stringify({ since: i.since ?? i.time_range?.since, until: i.until ?? i.time_range?.until });
      else params.date_preset = i.date_preset || "yesterday";
      const acct = toText(i.adAccount).startsWith("act_") ? toText(i.adAccount) : `act_${toText(i.adAccount)}`;
      return allPages(io, await graph(io, `${acct}/insights`, { params }), toNum(i.limit) || 100);
    },
  },
};

const IG_PROFILE = "username,name,biography,website,followers_count,follows_count,media_count,profile_picture_url,id";
const IG_MEDIA = "id,caption,permalink,media_type,media_url,thumbnail_url,timestamp,like_count,comments_count";

async function waitForContainer(io: ModuleIO, id: string) {
  for (let k = 0; k < 10; k++) {
    const s = await graph(io, id, { params: { fields: "status_code" } });
    if (s.status_code === "FINISHED" || !s.status_code) return;
    if (s.status_code === "ERROR" || s.status_code === "EXPIRED") throw new ModuleError(`${io.label}: Instagram could not process the media (${s.status_code})`, s);
    if (io.ctx.env.ENVIRONMENT !== "test") await new Promise((r) => setTimeout(r, 3000));
  }
  throw new ModuleError(`${io.label}: Instagram media still processing after 10 checks`);
}

const instagram: Record<string, ModuleImpl> = {
  "instagram-business:CreatePostPhoto": {
    effect: true,
    shadow: () => ({ id: "shadow", shadow: true }),
    async run(io) {
      const i = io.input;
      const acct = await ownAsset(io, i.accountId, "ig_id");
      const c = await graph(io, `${acct}/media`, { method: "POST", params: { image_url: i.image_url ?? i.imageUrl, caption: i.caption, alt_text: i.alt_text } });
      await waitForContainer(io, c.id);
      return graph(io, `${acct}/media_publish`, { method: "POST", params: { creation_id: c.id } });
    },
  },
  /** Comments on a media item; given a comment id (from the New comment trigger), replies to it instead. */
  "instagram-business:CreateComment": {
    effect: true,
    shadow: () => ({ id: "shadow", shadow: true }),
    async run(io) {
      const id = toText(io.input.id ?? io.input.mediaId);
      try {
        return await graph(io, `${id}/comments`, { method: "POST", params: { message: io.input.message } });
      } catch (e) {
        if (!(e instanceof ModuleError)) throw e;
        return graph(io, `${id}/replies`, { method: "POST", params: { message: io.input.message } });
      }
    },
  },
  /** Another business/creator account's public profile (Business Discovery). */
  "instagram-business:GetUserData": {
    async run(io) {
      const u = toText(io.input.username).replace(/^@/, "").trim();
      const b = await graph(io, toText(io.input.accountId), { params: { fields: `business_discovery.username(${u}){${IG_PROFILE}}` } });
      return b.business_discovery ?? {};
    },
  },
  "instagram-business:GetUserDataMedia": {
    async run(io) {
      const u = toText(io.input.username).replace(/^@/, "").trim();
      const n = Math.max(1, Math.min(toNum(io.input.limit) || 25, 100));
      const b = await graph(io, toText(io.input.accountId), { params: { fields: `business_discovery.username(${u}){media.limit(${n}){${IG_MEDIA}}}` } });
      return (b.business_discovery?.media?.data ?? []).slice(0, n);
    },
  },
};

// ---------- LinkedIn ----------
const LI = "https://api.linkedin.com";
/** LinkedIn's "little text" format treats these as markup unless escaped. */
export const liEscape = (s: string) => s.replace(/[\\|{}@[\]()<>#*_~]/g, (c) => "\\" + c);

async function liHeaders(io: ModuleIO) {
  const c = await io.connection();
  if (!c.secret.access_token) throw new Error(`${io.label}: connection ${c.label} has no LinkedIn access token`);
  return { Authorization: `Bearer ${c.secret.access_token}`, "LinkedIn-Version": CONFIG.LINKEDIN_VERSION, "X-Restli-Protocol-Version": "2.0.0" };
}

async function liAuthor(io: ModuleIO, headers: Record<string, string>) {
  const c = await io.connection();
  if (c.owner) return ownAsset(io, io.input.author, "author_urn");
  if (io.input.author) return toText(io.input.author);
  if (c.config?.author_urn) return c.config.author_urn as string;
  const r = await request(io, `${LI}/v2/userinfo`, { headers: { Authorization: headers.Authorization } });
  return `urn:li:person:${(r.body as any).sub}`;
}

const linkedin: Record<string, ModuleImpl> = {
  "linkedin:ShareImage": {
    effect: true,
    shadow: () => ({ id: "shadow", shadow: true }),
    async run(io) {
      const i = io.input;
      const h = await liHeaders(io);
      const author = await liAuthor(io, h);
      let image = toText(i.imageUrn);
      if (!image) {
        const init = await request(io, `${LI}/rest/images?action=initializeUpload`, {
          method: "POST",
          headers: { ...h, "Content-Type": "application/json" },
          body: JSON.stringify({ initializeUploadRequest: { owner: author } }),
        });
        const v = (init.body as any).value;
        await request(io, v.uploadUrl, { method: "PUT", headers: { Authorization: h.Authorization }, body: toBytes(i.data) });
        image = v.image;
      }
      const r = await request(io, `${LI}/rest/posts`, {
        method: "POST",
        headers: { ...h, "Content-Type": "application/json" },
        body: JSON.stringify({
          author,
          commentary: liEscape(toText(i.content ?? "")),
          visibility: i.visibility || "PUBLIC",
          distribution: { feedDistribution: i.feedDistribution || "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
          content: { media: { id: image, ...(i.title ? { title: toText(i.title) } : {}) } },
          lifecycleState: "PUBLISHED",
          isReshareDisabledByAuthor: !!i.isReshareDisabledByAuthor,
        }),
      });
      return { id: r.headers["x-restli-id"] ?? (r.body as any)?.id, image };
    },
  },
};

// ---------- Apify ----------
const apify: Record<string, ModuleImpl> = {
  "apify:apifyApiCall": apiCallModule(
    () => "https://api.apify.com",
    async (io) => {
      const c = await io.connection();
      const t = c.secret.token ?? c.secret.api_token;
      if (!t) throw new Error(`${io.label}: connection ${c.label} has no Apify token`);
      return { Authorization: `Bearer ${t}` };
    },
  ),
};

export const SOCIAL: Record<string, ModuleImpl> = { ...facebook, ...insights, ...instagram, ...linkedin, ...apify };
