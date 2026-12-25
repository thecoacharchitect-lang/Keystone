/**
 * Publishing and comment reading for The Coach Architect platform, on a client's own connection.
 * The platform decides WHAT and WHEN (only client-approved posts); this file holds the token and
 * posts only to the page or account connected to that client. Official APIs only.
 */
import { CONFIG } from "../config";
import type { Platform } from "../engine/intake";
import { googleAccess, openConnection } from "./client-connections";
import { liEscape } from "./modules/social";

export type PublishApp = "facebook" | "instagram" | "linkedin" | "youtube";
export const isPublishApp = (a: unknown): a is PublishApp => a === "facebook" || a === "instagram" || a === "linkedin" || a === "youtube";

/** `unclear` means the post may or may not be out, so nobody should retry it blindly. */
export class PublishError extends Error {
  constructor(message: string, readonly unclear = false) {
    super(message);
  }
}

const GRAPH = () => `https://graph.facebook.com/${CONFIG.META_GRAPH_VERSION}`;
const isVideo = (url: string) => /\.(mp4|mov)(\?|$)/i.test(url);
const MAX_IMAGE = 8 * 1024 * 1024;

export interface Content {
  caption: string;
  media: string[];
}

async function call(p: Platform, url: string, init: RequestInit, final = false): Promise<{ body: any; headers: Headers }> {
  let res: Response;
  try {
    res = await p.fetch(url, init);
  } catch {
    throw new PublishError("could not reach the service", final);
  }
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok || body?.error) throw new PublishError(String(body?.error?.message ?? body?.message ?? `HTTP ${res.status}`).slice(0, 250), final && res.status >= 500);
  return { body, headers: res.headers };
}

const graphPost = (p: Platform, token: string, path: string, params: Record<string, unknown>, final = false) =>
  call(p, `${GRAPH()}/${path}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(params) }, final).then((r) => r.body);
const graphGet = (p: Platform, token: string, path: string) => call(p, `${GRAPH()}/${path}`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.body);

async function facebook(p: Platform, token: string, page: string, c: Content, own = false): Promise<string> {
  const access_token = own ? token : (await graphGet(p, token, `${page}?fields=access_token`)).access_token;
  if (!access_token) throw new PublishError("we can see the Page but cannot post to it");
  if (!c.media.length) return (await graphPost(p, access_token, `${page}/feed`, { message: c.caption }, true)).id;
  if (isVideo(c.media[0])) return (await graphPost(p, access_token, `${page}/videos`, { file_url: c.media[0], description: c.caption }, true)).id;
  if (c.media.length === 1) {
    const b = await graphPost(p, access_token, `${page}/photos`, { url: c.media[0], message: c.caption, published: true }, true);
    return b.post_id ?? b.id;
  }
  const attached: { media_fbid: string }[] = [];
  for (const url of c.media) attached.push({ media_fbid: (await graphPost(p, access_token, `${page}/photos`, { url, published: false })).id });
  return (await graphPost(p, access_token, `${page}/feed`, { message: c.caption, attached_media: attached }, true)).id;
}

/** Instagram prepares media first; publishing is only possible once it is ready. */
async function ready(p: Platform, token: string, id: string) {
  for (let k = 0; k < 20; k++) {
    const s = await graphGet(p, token, `${id}?fields=status_code`);
    if (s.status_code === "FINISHED" || !s.status_code) return;
    if (s.status_code === "ERROR" || s.status_code === "EXPIRED") break;
    if (p.env.ENVIRONMENT !== "test") await new Promise((r) => setTimeout(r, 5000));
  }
  throw new PublishError("Instagram could not prepare the media");
}

async function instagram(p: Platform, token: string, account: string, c: Content): Promise<string> {
  if (!c.media.length) throw new PublishError("Instagram needs an image or a video");
  const create = async (params: Record<string, unknown>) => {
    const { id } = await graphPost(p, token, `${account}/media`, params);
    await ready(p, token, id);
    return id as string;
  };
  let container: string;
  if (c.media.length === 1) {
    const url = c.media[0];
    container = await create(isVideo(url) ? { media_type: "REELS", video_url: url, caption: c.caption } : { image_url: url, caption: c.caption });
  } else {
    const children: string[] = [];
    for (const url of c.media) children.push(await create(isVideo(url) ? { media_type: "VIDEO", video_url: url, is_carousel_item: true } : { image_url: url, is_carousel_item: true }));
    container = await create({ media_type: "CAROUSEL", children, caption: c.caption });
  }
  return (await graphPost(p, token, `${account}/media_publish`, { creation_id: container }, true)).id;
}

async function linkedin(p: Platform, token: string, author: string, c: Content): Promise<string> {
  if (c.media.length > 1 || (c.media[0] && isVideo(c.media[0]))) throw new PublishError("only text and single images can be posted to LinkedIn automatically");
  const headers = { Authorization: `Bearer ${token}`, "LinkedIn-Version": CONFIG.LINKEDIN_VERSION, "X-Restli-Protocol-Version": "2.0.0", "Content-Type": "application/json" };
  let image: string | undefined;
  if (c.media.length) {
    const file = await p.fetch(c.media[0]);
    if (!file.ok || !(file.headers.get("content-type") ?? "").startsWith("image/")) throw new PublishError("the media link is not a direct link to an image");
    const bytes = await file.arrayBuffer();
    if (bytes.byteLength > MAX_IMAGE) throw new PublishError("the image is larger than 8 MB");
    const { body } = await call(p, "https://api.linkedin.com/rest/images?action=initializeUpload", { method: "POST", headers, body: JSON.stringify({ initializeUploadRequest: { owner: author } }) });
    const up = await p.fetch(body.value.uploadUrl, { method: "PUT", headers: { Authorization: headers.Authorization }, body: bytes });
    if (!up.ok) throw new PublishError("LinkedIn refused the image");
    image = body.value.image;
  }
  const r = await call(p, "https://api.linkedin.com/rest/posts", {
    method: "POST",
    headers,
    body: JSON.stringify({
      author,
      commentary: liEscape(c.caption),
      visibility: "PUBLIC",
      distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
      ...(image ? { content: { media: { id: image } } } : {}),
      lifecycleState: "PUBLISHED",
      isReshareDisabledByAuthor: false,
    }),
  }, true);
  return r.headers.get("x-restli-id") ?? r.body?.id ?? "posted";
}

const MAX_VIDEO = 64 * 1024 * 1024;

/** A YouTube Short: one video, titled from the caption's first line, uploaded in one resumable request. */
async function youtube(p: Platform, refresh: string, c: Content): Promise<string> {
  if (c.media.length !== 1 || !isVideo(c.media[0])) throw new PublishError("YouTube needs exactly one video link (.mp4 or .mov)");
  const t = await googleAccess(p, refresh);
  if (!("body" in t)) throw new PublishError(`YouTube sign-in no longer works (${(t as { why: string }).why}); reconnect it`);
  const auth = { Authorization: `Bearer ${t.body.access_token}` };
  const file = await p.fetch(c.media[0]);
  const type = (file.headers.get("content-type") ?? "").split(";")[0];
  if (!file.ok || !type.startsWith("video/")) throw new PublishError("the media link is not a direct link to a video");
  const bytes = await file.arrayBuffer();
  if (bytes.byteLength > MAX_VIDEO) throw new PublishError("the video is larger than 64 MB");
  const lines = c.caption.split("\n").map((l) => l.trim()).filter(Boolean);
  const title = (lines[0] ?? "Short").replace(/[<>]/g, "").slice(0, 90) || "Short";
  const description = /#shorts/i.test(c.caption) ? c.caption : `${c.caption}\n\n#Shorts`;
  const start = await call(p, "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Length": String(bytes.byteLength), "X-Upload-Content-Type": type },
    body: JSON.stringify({ snippet: { title, description: description.slice(0, 4900), categoryId: "22" }, status: { privacyStatus: "public", selfDeclaredMadeForKids: false } }),
  });
  const upload = start.headers.get("location");
  if (!upload) throw new PublishError("YouTube did not give an upload address");
  const done = await call(p, upload, { method: "PUT", headers: { ...auth, "Content-Type": type }, body: bytes }, true);
  if (!done.body?.id) throw new PublishError("YouTube did not confirm the upload", true);
  return String(done.body.id);
}

/** The client's own page or account and the token that may act on it. */
async function target(p: Platform, workspace: string, app: PublishApp) {
  const c = await openConnection(p, `client:${app}`, workspace);
  const asset = app === "facebook" ? c.config?.page_id : app === "instagram" ? c.config?.ig_id : app === "youtube" ? c.config?.channel_id : c.config?.author_urn;
  const token = c.secret.access_token ?? c.secret.token ?? c.secret.refresh_token;
  if (!asset || !token) throw new PublishError(`${app} is not fully connected`);
  /** `own` = the client signed in, so for Facebook this already is the Page's token. */
  return { asset: String(asset), token: String(token), own: !!c.config?.signed_in };
}

export async function publish(p: Platform, workspace: string, app: PublishApp, content: Content): Promise<string> {
  const { asset, token, own } = await target(p, workspace, app);
  return app === "facebook" ? facebook(p, token, asset, content, own) : app === "instagram" ? instagram(p, token, asset, content) : app === "youtube" ? youtube(p, token, content) : linkedin(p, token, asset, content);
}

export interface Comment {
  id: string;
  post_id: string;
  name: string;
  message: string;
}

/** Comments on posts this platform published (Facebook and Instagram). Never writes anything. */
export async function readComments(p: Platform, workspace: string, app: "facebook" | "instagram", ids: string[]): Promise<Comment[]> {
  const { asset, token: house, own } = await target(p, workspace, app);
  const token = app === "facebook" && !own ? ((await graphGet(p, house, `${asset}?fields=access_token`)).access_token ?? house) : house;
  const out: Comment[] = [];
  for (const id of ids) {
    try {
      // The post must belong to this client's page or account: one agency token can see many.
      if (app === "facebook" && id.includes("_") && !id.startsWith(`${asset}_`)) continue;
      if (app === "instagram" && (await graphGet(p, token, `${id}?fields=owner`)).owner?.id !== asset) continue;
      const fields = app === "facebook" ? "id,message,from" : "id,text,username";
      const b = await graphGet(p, token, `${id}/comments?fields=${fields}&limit=100`);
      for (const c of b.data ?? []) out.push({ id: c.id, post_id: id, name: app === "facebook" ? (c.from?.name ?? "") : (c.username ?? ""), message: c.message ?? c.text ?? "" });
    } catch {
      /* a deleted or unreadable post does not stop the others */
    }
  }
  return out;
}
